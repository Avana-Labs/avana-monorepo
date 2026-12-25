// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Intents and SIWE sessions in Convex: only the signed-in wallet records and reads its intents, a hash is recorded
// once, no calldata field exists; a revoked or expired session ends access before the Convex JWT does; the session
// mutations refuse a caller without the server secret. The secret is generated at run time.

import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import schema from "../../convex/schema";
import { api, internal } from "../../convex/_generated/api";

const modules = import.meta.glob("../../convex/**/*.*s");
const WALLET = "0x00000000000000000000000000000000000000a1";
const OTHER = "0x00000000000000000000000000000000000000b2";
const TX = `0x${"ab".repeat(32)}`;
const SID = "c".repeat(64);
let secret = "";

beforeEach(() => {
  secret = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");
  vi.stubEnv("CONVEX_SESSION_SECRET", secret);
});
afterEach(() => vi.unstubAllEnvs());

async function served(t: ReturnType<typeof convexTest>) {
  await t.mutation(internal.deployments.setDeployment, {
    chainId: 1,
    hubs: [{ address: OTHER, label: "Stable LP Hub", tier: 1 }],
    lendSpokes: [OTHER],
    cdpSpokes: [],
   
    marketRegistry: OTHER,
    timelock: OTHER,
    explorerUrl: "https://etherscan.io",
    nativeUsdFeed: OTHER,
    release: "v1.0.0",
  });
}

describe("intents", () => {
  test("records status transitions and exposes the trail only to the wallet that submitted it", async () => {
    const t = convexTest(schema, modules);
    await served(t);
    const me = t.withIdentity({ subject: WALLET });
    const request = { wallet: WALLET, chainId: 1, txHash: TX };
    const { id } = await me.mutation(api.intents.submit, { ...request, kind: "repay" });
    await t.mutation(internal.intents.apply, {
      id, expected: "pending", next: { status: "failed", blockNumber: "123", blockHash: TX },
    });
    await t.mutation(internal.intents.apply, { id, expected: "failed", next: null });
    await t.mutation(internal.intents.apply, { id, expected: "failed", next: { status: "pending" } });
    const trail = await me.query(api.intents.auditTrail, request);
    expect(trail).toMatchObject([
      { status: "pending", at: expect.any(Number) },
      { status: "failed", at: expect.any(Number), blockNumber: "123" },
      { status: "pending", at: expect.any(Number) },
    ]);
    await expect(t.query(api.intents.auditTrail, request)).rejects.toThrow(/UNAUTHENTICATED/);
    const stranger = t.withIdentity({ subject: OTHER });
    await expect(stranger.query(api.intents.auditTrail, request)).rejects.toThrow(/WALLET_MISMATCH/);
    expect(await stranger.query(api.intents.auditTrail, { ...request, wallet: OTHER })).toBeNull();
  });

  test("a successful intent label alone cannot award points or establish membership", async () => {
    const t = convexTest(schema, modules);
    await served(t);
    const me = t.withIdentity({ subject: WALLET });
    const { id } = await me.mutation(api.intents.submit, { wallet: WALLET, chainId: 1, txHash: TX, kind: "borrow" });
    await t.mutation(internal.intents.apply, { id, expected: "pending", next: { status: "included", blockNumber: "123", blockHash: TX } });
    expect(await t.run((ctx) => ctx.db.query("rewardEvents").collect())).toEqual([]);
  });

  test("a finalized activity event settles the Dashboard status before the receipt tracker runs", async () => {
    const t = convexTest(schema, modules);
    await served(t);
    const me = t.withIdentity({ subject: WALLET });
    const hash = { chainId: 1, txHash: TX };
    await me.mutation(api.intents.submit, { ...hash, wallet: WALLET, kind: "repay" });
    const other = t.withIdentity({ subject: OTHER });
    await other.mutation(api.intents.submit, { ...hash, wallet: OTHER, kind: "repay" });
    await t.run((ctx) => ctx.db.insert("ingestedLogs", {
      ...hash, key: "final-repay", kind: "AaveAdapter.Repaid", blockNumber: "123",
      blockHash: TX, logIndex: 0, address: OTHER, at: Date.now(), args: {}, wallet: WALLET,
    }));
    expect(await me.query(api.intents.listForWallet, { wallet: WALLET })).toMatchObject([
      { status: "indexed", final: true, blockNumber: "123" },
    ]);
    expect(await other.query(api.intents.listForWallet, { wallet: OTHER })).toMatchObject([
      { status: "pending", final: false },
    ]);
  });

  test("the signed-in wallet records a hash once and reads it with its explorer link", async () => {
    const t = convexTest(schema, modules);
    await served(t);
    const me = t.withIdentity({ subject: WALLET });
    const first = await me.mutation(api.intents.submit, { wallet: WALLET, chainId: 1, txHash: TX.toUpperCase().replace("0X", "0x"), kind: "borrow", page: { scope: "pool", slug: "eth-usdc-usdt" } });
    const again = await me.mutation(api.intents.submit, { wallet: WALLET, chainId: 1, txHash: TX, kind: "borrow" });
    expect(again.id).toBe(first.id);
    const rows = await me.query(api.intents.listForWallet, { wallet: WALLET });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ txHash: TX, status: "pending", final: false, href: `https://etherscan.io/tx/${TX}` });
    expect(Object.keys(rows[0]!)).not.toContain("calldata");
  });

  test("refuses another wallet, unknown kinds, malformed hashes and unserved chains", async () => {
    const t = convexTest(schema, modules);
    await served(t);
    const me = t.withIdentity({ subject: WALLET });
    await expect(me.mutation(api.intents.submit, { wallet: OTHER, chainId: 1, txHash: TX, kind: "borrow" })).rejects.toThrow(/WALLET_MISMATCH/);
    await expect(me.mutation(api.intents.submit, { wallet: WALLET, chainId: 1, txHash: TX, kind: "transfer-all" })).rejects.toThrow(/unknown kind/);
    await expect(me.mutation(api.intents.submit, { wallet: WALLET, chainId: 1, txHash: "0x12", kind: "borrow" })).rejects.toThrow(/32-byte/);
    await expect(me.mutation(api.intents.submit, { wallet: WALLET, chainId: 8453, txHash: TX, kind: "borrow" })).rejects.toThrow(/not served/);
    await me.mutation(api.intents.submit, { wallet: WALLET, chainId: 1, txHash: TX, kind: "borrow" });
    const other = await t.withIdentity({ subject: OTHER }).mutation(api.intents.submit, { wallet: OTHER, chainId: 1, txHash: TX, kind: "borrow" });
    expect(other.status).toBe("pending");
    expect(await me.query(api.intents.listForWallet, { wallet: WALLET })).toHaveLength(1);
  });
});

describe("wallet read limits", () => {
  test("anonymous and other wallets cannot spend the owner's budget for any of the three actions", async () => {
    const t = convexTest(schema, modules);
    const requests = [
      (client: Pick<typeof t, "action">) => client.action(api.wallet.live.accounts, { chainId: 1, wallet: WALLET }),
      (client: Pick<typeof t, "action">) => client.action(api.wallet.history.older, { chainId: 1, wallet: WALLET }),
      (client: Pick<typeof t, "action">) => client.action(api.wallet.backfill.run, { wallet: WALLET }),
    ];
    const stranger = t.withIdentity({ subject: OTHER });
    for (const request of requests) {
      await expect(request(t)).rejects.toThrow(/UNAUTHENTICATED/);
      await expect(request(stranger)).rejects.toThrow(/WALLET_MISMATCH/);
    }
    expect(await t.run((ctx) => ctx.db.query("rateLimitBuckets").collect())).toEqual([]);
  });

  test("old global and public wallet buckets cannot limit an owner; wallets and backfill have independent budgets", async () => {
    const t = convexTest(schema, modules);
    await t.run(async (ctx) => {
      const keys = ["live:*", "history:*", `live:${WALLET}`, `history:${WALLET}`, `wallet-read:history:${OTHER}`];
      for (const key of keys) await ctx.db.insert("rateLimitBuckets", { key, count: 1_000, resetAt: Date.now() + 60_000 });
    });
    const me = t.withIdentity({ subject: WALLET });
    await expect(me.action(api.wallet.live.accounts, { chainId: 1, wallet: WALLET })).rejects.toThrow(/not served/);
    await expect(me.action(api.wallet.history.older, { chainId: 1, wallet: WALLET })).rejects.toThrow(/not served/);
    expect(await me.action(api.wallet.backfill.run, { wallet: WALLET })).toEqual({ status: "done" });
    expect(await me.action(api.wallet.backfill.run, { wallet: WALLET })).toEqual({ status: "rateLimited" });
    await expect(me.action(api.wallet.history.older, { chainId: 1, wallet: WALLET })).rejects.toThrow(/not served/);
  });

  test("a basis read is charged to the history budget as well as its own", async () => {
    const t = convexTest(schema, modules);
    await t.run((ctx) => ctx.db.insert("rateLimitBuckets", { key: `wallet-read:history:${WALLET}`, count: 1_000, resetAt: Date.now() + 60_000 }));
    const me = t.withIdentity({ subject: WALLET });
    expect(await me.action(api.wallet.history.older, { chainId: 1, wallet: WALLET, basis: true })).toEqual({ status: "rateLimited" });
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query("rateLimitBuckets").collect()) await ctx.db.delete(row._id);
      await ctx.db.insert("rateLimitBuckets", { key: `wallet-read:basis:${WALLET}`, count: 1_000, resetAt: Date.now() + 60_000 });
    });
    expect(await me.action(api.wallet.history.older, { chainId: 1, wallet: WALLET, basis: true })).toEqual({ status: "rateLimited" });
    await expect(me.action(api.wallet.history.older, { chainId: 1, wallet: WALLET })).rejects.toThrow(/not served/);
  });
});

describe("SIWE nonces", () => {
  test("a nonce is consumed once and a replay is refused", async () => {
    const t = convexTest(schema, modules);
    const nonce = "ab".repeat(16);
    const expiresAt = Date.now() + 60_000;
    expect(await t.mutation(api.siweSessions.issueNonce, { secret, nonce, expiresAt })).toEqual({ issued: true });
    expect(await t.mutation(api.siweSessions.consumeNonce, { secret, nonce })).toEqual({ consumed: true });
    expect(await t.mutation(api.siweSessions.consumeNonce, { secret, nonce })).toEqual({ consumed: false });
    await expect(t.mutation(api.siweSessions.issueNonce, { secret: "nope", nonce, expiresAt })).rejects.toThrow(/UNAUTHORIZED/);
  });
});

describe("SIWE sessions", () => {
  const future = () => Date.now() + 60 * 60 * 1000;

  test("refuse callers without the server secret", async () => {
    const t = convexTest(schema, modules);
    await expect(t.mutation(api.siweSessions.open, { secret: "wrong", sessionId: SID, wallet: WALLET, expiresAt: future() })).rejects.toThrow(/UNAUTHORIZED/);
    vi.stubEnv("CONVEX_SESSION_SECRET", "");
    await expect(t.mutation(api.siweSessions.open, { secret: "", sessionId: SID, wallet: WALLET, expiresAt: future() })).rejects.toThrow(/UNAUTHORIZED/);
  });

  test("a JWT naming a session works while it is open and stops after logout", async () => {
    const t = convexTest(schema, modules);
    await served(t);
    expect(await t.mutation(api.siweSessions.open, { secret, sessionId: SID, wallet: WALLET, expiresAt: future() })).toEqual({ opened: true });
    const me = t.withIdentity({ subject: WALLET, sid: SID } as never);
    expect(await me.query(api.intents.listForWallet, { wallet: WALLET })).toEqual([]);
    expect(await t.mutation(api.siweSessions.revoke, { secret, sessionId: SID })).toEqual({ revoked: true });
    await expect(me.query(api.intents.listForWallet, { wallet: WALLET })).rejects.toThrow(/SESSION_ENDED/);
    expect(await t.query(api.siweSessions.status, { secret, sessionId: SID })).toMatchObject({ active: false, wallet: WALLET });
  });

  test("signing in completes the connect-wallet quest once", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(api.siweSessions.open, { secret, sessionId: SID, wallet: WALLET, expiresAt: future() });
    await t.mutation(api.siweSessions.open, { secret, sessionId: "f".repeat(64), wallet: WALLET, expiresAt: future() });
    const s = await t.withIdentity({ subject: WALLET }).query(api.wallet.rewards.summary, { wallet: WALLET });
    expect(s.completedQuests).toContain("connect-wallet");
    expect(s.questPoints).toBe(25);
  });

  test("profiles, onboarding and support stop with the session too", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(api.siweSessions.open, { secret, sessionId: SID, wallet: WALLET, expiresAt: future() });
    const me = t.withIdentity({ subject: WALLET, sid: SID } as never);
    expect(await me.query(api.wallet.profiles.getMine, {})).toBeNull();
    await t.mutation(api.siweSessions.revoke, { secret, sessionId: SID });
    await expect(me.query(api.wallet.profiles.getMine, {})).rejects.toThrow(/SESSION_ENDED/);
    await expect(me.query(api.onboarding.getOnboardingGateState, { wallet: WALLET })).rejects.toThrow(/SESSION_ENDED/);
    await expect(me.mutation(api.support.submitSupportRequest, { category: "other", topic: "t", message: "m" })).rejects.toThrow(/SESSION_ENDED/);
  });

  test("Ask AI and wallet actions stop with the session; legacy browser tokens cannot bypass the check", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(api.siweSessions.open, { secret, sessionId: SID, wallet: WALLET, expiresAt: future() });
    const me = t.withIdentity({ subject: WALLET, scope: "wallet", sid: SID });
    expect(await me.query(api.askAI.list, {})).toEqual([]);
    await t.mutation(api.siweSessions.revoke, { secret, sessionId: SID });
    await expect(me.query(api.askAI.list, {})).rejects.toThrow(/SESSION_ENDED/);
    await expect(me.query(api.askAITools.portfolio, {})).rejects.toThrow(/SESSION_ENDED/);
    await expect(me.action(api.wallet.backfill.run, { wallet: WALLET })).rejects.toThrow(/SESSION_ENDED/);
    await expect(t.withIdentity({ subject: WALLET, scope: "wallet" }).query(api.askAI.list, {})).rejects.toThrow(/SESSION_ENDED/);
    expect(await t.withIdentity({ subject: "ask-guest:example" }).query(api.askAI.list, {})).toEqual([]);
  });

  test("a deployed backend refuses a wallet token that names no session; a local one takes it", async () => {
    const t = convexTest(schema, modules);
    const dev = t.withIdentity({ subject: WALLET, scope: "wallet-dev" });
    const unscoped = t.withIdentity({ subject: WALLET });
    try {
      for (const issuer of ["https://app.avana.cc", "http://localhost.evil.example", ""]) {
        vi.stubEnv("SIWE_JWT_ISSUER", issuer);
        await expect(dev.query(api.wallet.profiles.getMine, {})).rejects.toThrow(/SESSION_ENDED/);
        await expect(unscoped.query(api.wallet.profiles.getMine, {})).rejects.toThrow(/SESSION_ENDED/);
      }
      expect(await t.withIdentity({ subject: "ask-guest:example", scope: "ask-ai" }).query(api.askAI.list, {})).toEqual([]);
      vi.stubEnv("SIWE_JWT_ISSUER", "http://localhost:3000");
      expect(await dev.query(api.wallet.profiles.getMine, {})).toBeNull();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  test("prune clears a backlog larger than one batch", async () => {
    vi.useFakeTimers();
    try {
      const t = convexTest(schema, modules);
      const old = Date.now() - 2 * 24 * 60 * 60 * 1000;
      await t.run(async (ctx) => {
        for (let i = 0; i < 501; i++) await ctx.db.insert("siweNonces", { nonce: i.toString(16).padStart(32, "0"), expiresAt: old });
      });
      await t.mutation(internal.siweSessions.prune, {});
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      expect(await t.run((ctx) => ctx.db.query("siweNonces").collect())).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  test("sign out everywhere revokes every open session, and bounds are enforced", async () => {
    const t = convexTest(schema, modules);
    for (const sid of ["d".repeat(64), "e".repeat(64)]) await t.mutation(api.siweSessions.open, { secret, sessionId: sid, wallet: WALLET, expiresAt: future() });
    const old = "d".repeat(64);
    expect(await t.mutation(api.siweSessions.revokeWallet, { secret, sessionId: old })).toEqual({ active: true, revoked: 2 });
    await expect(t.mutation(api.siweSessions.open, { secret, sessionId: "F".repeat(64), wallet: WALLET, expiresAt: future() })).rejects.toThrow(/SHA-256/);
    await expect(t.mutation(api.siweSessions.open, { secret, sessionId: SID, wallet: WALLET, expiresAt: Date.now() + 8 * 24 * 60 * 60 * 1000 })).rejects.toThrow(/7 days/);
    // The web server stamps "now + 7 days" by its own clock, which can run a little ahead of this one.
    expect(await t.mutation(api.siweSessions.open, { secret, sessionId: "c".repeat(64), wallet: WALLET, expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000 + 2000 })).toEqual({ opened: true });
    await t.mutation(api.siweSessions.open, { secret, sessionId: SID, wallet: WALLET, expiresAt: future() });
    expect(await t.mutation(api.siweSessions.revokeWallet, { secret, sessionId: old })).toEqual({ active: false, revoked: 0 });
    expect(await t.query(api.siweSessions.status, { secret, sessionId: SID })).toMatchObject({ active: true });
    await expect(t.mutation(api.siweSessions.open, { secret, sessionId: SID, wallet: OTHER, expiresAt: future() })).rejects.toThrow(/another wallet/);
  });
});
