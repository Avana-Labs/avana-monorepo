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
import { LOCK_MS, MAX_NEW_WALLETS_PER_NETWORK_PER_DAY } from "../../convex/faucetGrants";
import { ammProtocolOf } from "../../convex/ingest/apply";
import { fixtureMarkets } from "@avana/services-common/fixtures";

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
  test("a finished grant lists each sent step in the wallet's Activity, once", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(api.faucetGrants.claim, claimArgs(WALLET, 1));
    const steps = [...STEPS, { step: "token USDC", detail: "100 USDC (100000000 units) sent", txHash: `0x${"cd".repeat(32)}` }];
    await t.mutation(api.faucetGrants.finish, { secret, chainId: CHAIN_ID, wallet: WALLET, claimId: claimId(1), outcome: { status: "done", steps } });
    expect(await t.mutation(internal.faucetGrants.backfillGrantActivity, {})).toEqual({ written: 0 });
    const page = await t.query(api.wallet.activity.listForWallet, { wallet: WALLET, paginationOpts: { numItems: 10, cursor: null } });
    expect(page.page.map((r) => [r.kind, r.tokenAmountLabel ?? null])).toEqual(expect.arrayContaining([["grant", "100 USDC"], ["grant", null]]));
    expect(page.page).toHaveLength(2);
  });

  test("an LP grant names its pair and its value, and the backfill corrects a row stored before it did", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(api.faucetGrants.claim, claimArgs(WALLET, 1));
    const steps = [
      {
        step: "Uniswap v4 LP",
        detail: "USDC / DAI (market 3:1), full range, Uniswap v4: minted to the wallet, unpledged; up to 1000 USDC + 1000.1 DAI ($1,000 each) on ticks [-10, 10]",
        txHash: `0x${"ef".repeat(32)}`,
      },
    ];
    await t.mutation(api.faucetGrants.finish, { secret, chainId: CHAIN_ID, wallet: WALLET, claimId: claimId(1), outcome: { status: "done", steps } });
    const rows = () => t.query(api.wallet.activity.listForWallet, { wallet: WALLET, paginationOpts: { numItems: 10, cursor: null } });
    expect((await rows()).page).toMatchObject([{ kind: "grant", tokenSymbol: "USDC/DAI LP", amountUsd: 2_000 }]);
    // As a row from an earlier version stands in the table.
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("walletActivity").collect())[0]!;
      await ctx.db.patch(row._id, { tokenSymbol: "Uniswap v4 LP", amountLabel: "—", amountUsd: undefined });
    });
    expect(await t.mutation(internal.faucetGrants.backfillGrantActivity, {})).toEqual({ written: 1 });
    expect((await rows()).page).toMatchObject([{ kind: "grant", tokenSymbol: "USDC/DAI LP", amountUsd: 2_000 }]);
    expect(await t.mutation(internal.faucetGrants.backfillGrantActivity, {})).toEqual({ written: 0 });
  });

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
      integrations: [{ integrationId: 1, kind: "uniswap-v3", lpVault: a, riskModule: a }],
      markets: [],
      external: [{ group: "token", name: "USDC", address: a, standIn: true }],
    });
    // Once indexed, a market carries its band, its Spoke (its Borrow section) and whether it takes pledges now.
    const marketRow = await t.run((ctx) =>
      ctx.db.insert("markets", { ...fixtureMarkets[0]!, chainId: CHAIN_ID, integrationId: 1, marketId: "1", slug: "pool", spoke: a, bandLower: -101, bandUpper: 100, tickLower: -101, tickUpper: 100, ammProtocol: ammProtocolOf("uniswap-v3"), active: true, paused: false, frozen: false, updatedAt: 0 } as never),
    );
    const markets = async () => (await t.query(api.faucetGrants.chainManifest, { secret, chainId: CHAIN_ID }))!.markets;
    expect(await markets()).toMatchObject([{ marketId: "1", bandLower: -101, bandUpper: 100, spoke: a, open: true }]);
    await t.run((ctx) => ctx.db.patch(marketRow, { frozen: true } as never));
    expect(await markets()).toMatchObject([{ marketId: "1", open: false }]);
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
    const reclaimArgs = (n: number, kind: "lines" | "lp" | "gas") => ({ secret, chainId: CHAIN_ID, wallet: WALLET, claimId: claimId(n), kind, everyMs: 86_400_000 });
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
    // "Get LP" adds one market's LP to such a wallet all the same.
    expect(await t.mutation(api.faucetGrants.reclaim, reclaimArgs(11, "lp"))).toMatchObject({ state: "claimed", record: { steps: STEPS } });
    await t.mutation(api.faucetGrants.refinish, { secret, chainId: CHAIN_ID, wallet: WALLET, claimId: claimId(11), steps: STEPS, gasRefilled: false });
    // A failed gas or stake line is re-run like any other.
    await t.mutation(api.faucetGrants.reclaim, reclaimArgs(12, "lp"));
    await t.mutation(api.faucetGrants.refinish, { secret, chainId: CHAIN_ID, wallet: WALLET, claimId: claimId(12), steps: [...STEPS, { step: "stake GHO", detail: "Network is busy", failed: true }], gasRefilled: false });
    expect(await t.mutation(api.faucetGrants.reclaim, reclaimArgs(13, "lines"))).toMatchObject({ state: "claimed" });
    await t.mutation(api.faucetGrants.refinish, { secret, chainId: CHAIN_ID, wallet: WALLET, claimId: claimId(13), steps: STEPS, gasRefilled: false });

    expect(await t.mutation(api.faucetGrants.reclaim, reclaimArgs(8, "gas"))).toMatchObject({ state: "claimed" });
    await t.mutation(api.faucetGrants.refinish, { secret, chainId: CHAIN_ID, wallet: WALLET, claimId: claimId(8), steps: STEPS, gasRefilled: true });
    expect(await t.mutation(api.faucetGrants.reclaim, reclaimArgs(9, "gas"))).toEqual({ state: "wait", until: Date.now() + 86_400_000 });
    vi.setSystemTime(Date.now() + 86_400_001);
    expect(await t.mutation(api.faucetGrants.reclaim, reclaimArgs(10, "gas"))).toMatchObject({ state: "claimed" });
  });
});

// Josue, 24 Dec: ten new wallets a day from one network, so one person cannot empty the faucet.
describe("new wallets per network", () => {
  const walletOf = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;
  const HOME = "203.0.113.7";
  async function grantNew(t: ReturnType<typeof convexTest<typeof schema.tables>>, n: number, network?: string, chainId = CHAIN_ID) {
    const { state } = await t.mutation(api.faucetGrants.claim, { ...claimArgs(walletOf(n), n, chainId), ...(network ? { network } : {}) });
    if (state === "claimed")
      await t.mutation(api.faucetGrants.finish, { secret, chainId, wallet: walletOf(n), claimId: claimId(n), outcome: { status: "done", steps: STEPS } });
    return state;
  }

  test("the eleventh new wallet of the day waits; another network and the next day do not", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const t = convexTest(schema, modules);
    for (let n = 1; n <= MAX_NEW_WALLETS_PER_NETWORK_PER_DAY; n++) expect(await grantNew(t, n, HOME)).toBe("claimed");
    expect(await grantNew(t, 11, HOME)).toBe("full");
    expect(await grantNew(t, 12, "198.51.100.4")).toBe("claimed");
    expect(await grantNew(t, 13)).toBe("claimed");
    vi.setSystemTime(Date.now() + 25 * 60 * 60 * 1000);
    expect(await grantNew(t, 11, HOME)).toBe("claimed");
  });

  test("a wallet the faucet knows is served past the limit: its record, its second chain", async () => {
    const t = convexTest(schema, modules);
    for (let n = 1; n <= MAX_NEW_WALLETS_PER_NETWORK_PER_DAY; n++) await grantNew(t, n, HOME);
    expect(await grantNew(t, 1, HOME)).toBe("done");
    expect(await grantNew(t, 1, HOME, CHAIN_ID + 1)).toBe("claimed");
  });

  test("keeps a salted hash of the network, never its address", async () => {
    const t = convexTest(schema, modules);
    await grantNew(t, 1, HOME);
    const [row] = await t.run((ctx) => ctx.db.query("faucetGrants").collect());
    expect(row!.networkHash).toMatch(/^[0-9a-f]{32}$/);
    expect(JSON.stringify(row)).not.toContain(HOME);
  });
});
