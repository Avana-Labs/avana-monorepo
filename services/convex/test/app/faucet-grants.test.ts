// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The faucet's grant records and lock (faucetGrants.ts): a wallet is claimed once per chain, a chain runs one grant
// at a time, only the holding claim finishes it, a failed grant is claimed again, a stale claim expires, and every
// function refuses a caller without the server secret. The secret is generated at run time.

import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import schema from "../../convex/schema";
import { api, internal } from "../../convex/_generated/api";
import { LOCK_MS } from "../../convex/faucetGrants";

const modules = import.meta.glob("../../convex/**/*.*s");
const WALLET = "0x00000000000000000000000000000000000000A1";
const OTHER = "0x00000000000000000000000000000000000000b2";
const CHAIN_ID = 999;
const claimId = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const STEPS = [{ step: "check chain", detail: "chain 999" }, { step: "token WETH", detail: "5 WETH minted", txHash: `0x${"ab".repeat(32)}` }];
let secret = "";

beforeEach(() => {
  secret = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");
  vi.stubEnv("CONVEX_FAUCET_SECRET", secret);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

const claimArgs = (wallet: string, n: number, chainId = CHAIN_ID) => ({ secret, chainId, chain: "ethereum", wallet, claimId: claimId(n) });

describe("faucetGrants", () => {
  test("claims a wallet once, records the grant, and answers the record after", async () => {
    const t = convexTest(schema, modules);
    expect(await t.mutation(api.faucetGrants.claim, claimArgs(WALLET, 1))).toEqual({ state: "claimed" });
    // The same wallet again, and another wallet on the same chain, wait for the running grant.
    expect(await t.mutation(api.faucetGrants.claim, claimArgs(WALLET, 2))).toEqual({ state: "busy" });
    expect(await t.mutation(api.faucetGrants.claim, claimArgs(OTHER, 3))).toEqual({ state: "busy" });
    // Another chain runs side by side.
    expect(await t.mutation(api.faucetGrants.claim, claimArgs(OTHER, 4, CHAIN_ID + 1))).toEqual({ state: "claimed" });

    // Only the holding claim finishes the grant.
    const wrong = await t.mutation(api.faucetGrants.finish, { secret, chainId: CHAIN_ID, wallet: WALLET, claimId: claimId(2), outcome: { status: "done", steps: STEPS } });
    expect(wrong).toEqual({ finished: false });
    const done = await t.mutation(api.faucetGrants.finish, { secret, chainId: CHAIN_ID, wallet: WALLET, claimId: claimId(1), outcome: { status: "done", steps: STEPS } });
    expect(done).toMatchObject({ finished: true, record: { chainId: CHAIN_ID, chain: "ethereum", wallet: WALLET.toLowerCase(), steps: STEPS } });

    const again = await t.mutation(api.faucetGrants.claim, claimArgs(WALLET, 5));
    expect(again).toMatchObject({ state: "done", record: { chain: "ethereum", wallet: WALLET.toLowerCase(), steps: STEPS, grantedAt: expect.any(Number) } });
    // The chain is free again for the next wallet.
    expect(await t.mutation(api.faucetGrants.claim, claimArgs(OTHER, 6))).toEqual({ state: "claimed" });

    expect(await t.query(api.faucetGrants.recorded, { secret, wallet: WALLET, chainId: CHAIN_ID })).toHaveLength(1);
    expect(await t.query(api.faucetGrants.recorded, { secret, wallet: WALLET })).toHaveLength(1);
    // A pending grant is not a record.
    expect(await t.query(api.faucetGrants.recorded, { secret, wallet: OTHER })).toEqual([]);
  });

  test("a failed grant frees the chain and is claimed again", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(api.faucetGrants.claim, claimArgs(WALLET, 1));
    await t.mutation(api.faucetGrants.finish, {
      secret, chainId: CHAIN_ID, wallet: WALLET, claimId: claimId(1),
      outcome: { status: "failed", error: 'grant step "gas" failed', failedStep: "gas", steps: [] },
    });
    expect(await t.query(api.faucetGrants.recorded, { secret, wallet: WALLET })).toEqual([]);
    expect(await t.mutation(api.faucetGrants.claim, claimArgs(WALLET, 2))).toEqual({ state: "claimed" });
    const row = await t.run((ctx) => ctx.db.query("faucetGrants").collect());
    expect(row).toHaveLength(1);
    expect(row[0]).toMatchObject({ status: "pending", claimId: claimId(2) });
    expect(row[0]!.error).toBeUndefined();
  });

  test("a stale claim expires: the next claim takes over and the old one cannot finish", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-07T00:00:00Z"));
    const t = convexTest(schema, modules);
    await t.mutation(api.faucetGrants.claim, claimArgs(WALLET, 1));
    vi.setSystemTime(Date.now() + LOCK_MS - 1_000);
    expect(await t.mutation(api.faucetGrants.claim, claimArgs(OTHER, 2))).toEqual({ state: "busy" });
    vi.setSystemTime(Date.now() + 2_000);
    expect(await t.mutation(api.faucetGrants.claim, claimArgs(WALLET, 3))).toEqual({ state: "claimed" });
    const late = await t.mutation(api.faucetGrants.finish, { secret, chainId: CHAIN_ID, wallet: WALLET, claimId: claimId(1), outcome: { status: "done", steps: STEPS } });
    expect(late).toEqual({ finished: false });
  });

  test("serves the chain's manifest for the LP lines; null without a deployment", async () => {
    const t = convexTest(schema, modules);
    expect(await t.query(api.faucetGrants.chainManifest, { secret, chainId: CHAIN_ID })).toBeNull();
    const a = "0x00000000000000000000000000000000000000c1";
    await t.mutation(internal.deployments.setDeployment, {
      chainId: CHAIN_ID,
      hubs: [{ address: a, label: "Stable LP Hub", tier: 1 }],
      lendSpokes: [a],
      cdpSpokes: [],
      explorerUrl: "",
      nativeUsdFeed: a,
      release: "v1.0.0",
      integrations: [{ integrationId: 1, kind: "uniswap-v3", lpVault: a, riskModule: a, liquidationModule: a, aaveAdapter: a, flashloanRepay: a }],
      markets: [{ marketId: "1", integrationId: 1, kind: "full-range", name: "USDC/USDT", pool: `0x${"0".repeat(64)}`, spoke: a, hub: a, vaultToken: a, lpOracle: a, reserveId: "1", tokens: [a, a] }],
      external: [{ group: "token", name: "USDC", address: a, standIn: true }],
    });
    // The market is not indexed yet (no band): left out.
    expect(await t.query(api.faucetGrants.chainManifest, { secret, chainId: CHAIN_ID })).toEqual({
      chainId: CHAIN_ID,
      integrations: [{ integrationId: 1, kind: "uniswap-v3", lpVault: a }],
      markets: [],
      external: [{ group: "token", name: "USDC", address: a, standIn: true }],
    });
  });

  test("refuses a caller without the secret, and bad arguments", async () => {
    const t = convexTest(schema, modules);
    const wrong = "f".repeat(64);
    await expect(t.mutation(api.faucetGrants.claim, { ...claimArgs(WALLET, 1), secret: wrong })).rejects.toThrow(/UNAUTHORIZED/);
    await expect(t.query(api.faucetGrants.recorded, { secret: wrong, wallet: WALLET })).rejects.toThrow(/UNAUTHORIZED/);
    await expect(t.query(api.faucetGrants.chainManifest, { secret: wrong, chainId: CHAIN_ID })).rejects.toThrow(/UNAUTHORIZED/);
    await expect(
      t.mutation(api.faucetGrants.finish, { secret: wrong, chainId: CHAIN_ID, wallet: WALLET, claimId: claimId(1), outcome: { status: "done", steps: [] } }),
    ).rejects.toThrow(/UNAUTHORIZED/);
    await expect(t.mutation(api.faucetGrants.claim, claimArgs("0x1234", 1))).rejects.toThrow(/INVALID_GRANT/);
    await expect(t.mutation(api.faucetGrants.claim, { ...claimArgs(WALLET, 1), chain: "Ethereum!" })).rejects.toThrow(/INVALID_GRANT/);
    await expect(t.mutation(api.faucetGrants.claim, { ...claimArgs(WALLET, 1), chainId: 0 })).rejects.toThrow(/INVALID_GRANT/);
    vi.stubEnv("CONVEX_FAUCET_SECRET", "");
    await expect(t.mutation(api.faucetGrants.claim, { ...claimArgs(WALLET, 1), secret: "" })).rejects.toThrow(/UNAUTHORIZED/);
  });
  test("a granted row with failed lines is re-claimed, keeps its record, and refills gas once a day", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-08T00:00:00Z"));
    const t = convexTest(schema, modules);
    const failed = [...STEPS, { step: "Loop LP", detail: "429", failed: true }];
    const reclaimArgs = (n: number, kind: "lines" | "gas") => ({ secret, chainId: CHAIN_ID, wallet: WALLET, claimId: claimId(n), kind, everyMs: 86_400_000 });
    // Nothing granted yet: nothing to re-claim.
    expect(await t.mutation(api.faucetGrants.reclaim, reclaimArgs(1, "lines"))).toEqual({ state: "none" });
    await t.mutation(api.faucetGrants.claim, claimArgs(WALLET, 2));
    await t.mutation(api.faucetGrants.finish, { secret, chainId: CHAIN_ID, wallet: WALLET, claimId: claimId(2), outcome: { status: "done", steps: failed } });

    expect(await t.mutation(api.faucetGrants.reclaim, reclaimArgs(3, "lines"))).toMatchObject({ state: "claimed", record: { steps: failed } });
    // While it re-runs the chain is busy and the wallet is still granted.
    expect(await t.mutation(api.faucetGrants.claim, claimArgs(OTHER, 4))).toEqual({ state: "busy" });
    expect(await t.query(api.faucetGrants.recorded, { secret, wallet: WALLET })).toHaveLength(1);
    // A stale re-run lock goes back to the done grant, never a fresh grant.
    vi.setSystemTime(Date.now() + LOCK_MS + 1_000);
    expect(await t.mutation(api.faucetGrants.claim, claimArgs(WALLET, 5))).toMatchObject({ state: "done", record: { steps: failed } });

    await t.mutation(api.faucetGrants.reclaim, reclaimArgs(6, "lines"));
    expect(await t.mutation(api.faucetGrants.refinish, { secret, chainId: CHAIN_ID, wallet: WALLET, claimId: claimId(6), steps: STEPS, gasRefilled: false })).toEqual({ finished: true });
    // Nothing failed any more.
    expect(await t.mutation(api.faucetGrants.reclaim, reclaimArgs(7, "lines"))).toEqual({ state: "none" });

    expect(await t.mutation(api.faucetGrants.reclaim, reclaimArgs(8, "gas"))).toMatchObject({ state: "claimed" });
    await t.mutation(api.faucetGrants.refinish, { secret, chainId: CHAIN_ID, wallet: WALLET, claimId: claimId(8), steps: STEPS, gasRefilled: true });
    expect(await t.mutation(api.faucetGrants.reclaim, reclaimArgs(9, "gas"))).toEqual({ state: "wait", until: Date.now() + 86_400_000 });
    vi.setSystemTime(Date.now() + 86_400_001);
    expect(await t.mutation(api.faucetGrants.reclaim, reclaimArgs(10, "gas"))).toMatchObject({ state: "claimed" });
  });
});

describe("faucetGrants.activity", () => {
  test("lists a granted wallet's sent lines as Activity rows, never failed lines or a pending grant", async () => {
    const t = convexTest(schema, modules);
    const hash = (b: string) => `0x${b.repeat(32)}`;
    const steps = [
      { step: "check chain", detail: "chain 999" },
      { step: "gas", detail: "topped up to 0.05 ETH (50000000000000000 wei)", txHash: hash("01") },
      { step: "token USDC", detail: "1000 USDC (1000000000 units) sent", txHash: hash("02") },
      { step: "token GHO", detail: "execution reverted", failed: true },
      { step: "Loop LP", detail: "USDC/USDT (market 1:2), stable, Uniswap v4: minted to the wallet, unpledged; up to 1000 USDC + 1000 USDT ($1,000 each) on ticks [-10, 10]", txHash: hash("03") },
    ];
    expect(await t.mutation(api.faucetGrants.claim, claimArgs(WALLET, 1))).toEqual({ state: "claimed" });
    expect(await t.query(api.faucetGrants.activity, { wallet: WALLET })).toEqual([]);
    await t.mutation(api.faucetGrants.finish, { secret, chainId: CHAIN_ID, wallet: WALLET, claimId: claimId(1), outcome: { status: "done", steps } });
    const rows = await t.query(api.faucetGrants.activity, { wallet: WALLET });
    expect(rows.map((r) => [r.label, r.tokenAmountLabel, r.amountUsd, r.txHash])).toEqual([
      ["ETH", "0.05 ETH", undefined, hash("01")],
      ["USDC", "1000 USDC", undefined, hash("02")],
      ["USDC/USDT", undefined, 2000, hash("03")],
    ]);
    expect(JSON.stringify(rows)).not.toContain("reverted");
  });
});
