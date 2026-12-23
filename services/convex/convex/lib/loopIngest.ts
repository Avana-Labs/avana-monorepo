// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The Loop tables the import writes from one export record (ingest/apply.ts `applyPage`): LPVault position logs,
// the Spoke logs of announced accounts, LoopExecutor executions and the hooked pools with their fee modes. One
// row per log, so `rewindLoopRows` can delete what lies above a checkpoint. Every row carries its wallet once it is
// known (the account's, from `accounts`, or the event's own), so a wallet's rows are one indexed read.

import type { ExportRecord } from "@avana/services-common/export";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import type { LoopExecutionKind } from "./loop.ts";
import { refreshNftPledge } from "./pledgeCounts.ts";
import { tryNormalizeWallet, walletField } from "./wallet.ts";

const lower = (x: unknown) => String(x).toLowerCase();
const dec = (x: unknown) => (x === undefined || x === null ? "0" : String(x));

/** Writes the Loop rows of one record; a record of another kind writes nothing. */
export async function recordLoopLog(ctx: MutationCtx, dep: Doc<"deployments">, r: ExportRecord, at: number): Promise<void> {
  const chainId = dep.chainId;
  const a = r.args;
  const address = lower(r.address);
  const stamp = { blockNumber: r.blockNumber, logIndex: r.logIndex, txHash: r.txHash, at };
  const integration = (dep.integrations ?? []).find((i) => i.lpVault === address || i.aaveAdapter === address);

  /** Writes one position row with the position's wallet: this log's, else the pledging account's, else an earlier row's. */
  const position = async (lpVault: string, kind: Doc<"positionEvents">["kind"], extra: Partial<Omit<Doc<"positionEvents">, "_id" | "_creationTime">>) => {
    const positionKey = lower(a.positionKey);
    const earlier = await ctx.db
      .query("positionEvents")
      .withIndex("by_position", (q) => q.eq("chainId", chainId).eq("lpVault", lpVault).eq("positionKey", positionKey))
      .take(POSITION_ROWS_MAX);
    const wallet = tryNormalizeWallet(extra.wallet) ?? (await walletOfAccount(ctx, chainId, extra.account)) ?? earlier.find((e) => e.wallet)?.wallet ?? null;
    const rest = { ...extra };
    delete rest.wallet;
    await ctx.db.insert("positionEvents", { chainId, lpVault, positionKey, kind, ...rest, ...(wallet ? { wallet } : {}), ...stamp });
    // Rows written before the wallet was known (the pledge and its `wallet` log can arrive in either order) take it now.
    if (wallet) for (const e of earlier) if (!e.wallet) await ctx.db.patch(e._id, { wallet });
    // A pledge or a release moves the NFT between its markets' counts (lib/pledgeCounts.ts).
    if (kind === "pledged" || kind === "released") await refreshNftPledge(ctx, { chainId, lpVault, positionKey });
  };

  switch (r.kind) {
    case "LPVault.PositionPledged":
      if (integration) await position(address, "pledged", { integrationId: integration.integrationId, marketId: dec(a.marketId), account: lower(a.account) });
      return;
    case "AaveAdapter.Pledged":
      if (integration) await position(integration.lpVault, "wallet", { ...walletField(a.wallet), marketId: dec(a.marketId) });
      return;
    case "LPVault.FeesCollected":
      if (integration) await position(address, "collected", { amount0: dec(a.amount0), amount1: dec(a.amount1) });
      return;
    case "LPVault.PositionReleased":
      if (integration) await position(address, "released", {});
      return;
  }

  const debt = async (user: unknown, kind: Doc<"accountDebtEvents">["kind"], extra: Partial<Omit<Doc<"accountDebtEvents">, "_id" | "_creationTime">>) => {
    const proxy = lower(user);
    // Only accounts the AaveAdapter announced (AccountCreated is applied before the account's first Spoke log).
    const known = await ctx.db.query("accounts").withIndex("by_key", (q) => q.eq("chainId", chainId).eq("spoke", address).eq("proxy", proxy)).unique();
    if (known) await ctx.db.insert("accountDebtEvents", { chainId, spoke: address, proxy, kind, ...extra, ...walletField(known.wallet), ...stamp });
  };
  switch (r.kind) {
    case "AaveSpoke.Borrow":
      return debt(a.user, "borrow", { reserveId: dec(a.reserveId), amount: dec(a.drawnAmount) });
    case "AaveSpoke.Repay":
      return debt(a.user, "repay", { reserveId: dec(a.reserveId), amount: dec(a.totalAmountRepaid) });
    case "AaveSpoke.LiquidationCall":
      return debt(a.user, "liquidation", { reserveId: dec(a.debtReserveId), amount: dec(a.debtAmountRestored) });
    case "AaveSpoke.ReportDeficit":
      return debt(a.user, "deficit", { reserveId: dec(a.reserveId) });
    case "AaveSpoke.UpdateUserRiskPremium":
      return debt(a.user, "premium", { riskPremiumBps: Number(dec(a.riskPremium)) });
  }

  if (r.kind === "UniswapV4Integration.HookApprovalSet") {
    await ctx.db.insert("loopHookApprovals", { chainId, lpVault: address, hook: lower(a.hook), approved: a.approved === true || a.approved === "true", blockNumber: r.blockNumber, logIndex: r.logIndex });
    return;
  }
  const execution = LOOP_EXECUTION_KINDS[r.kind];
  if (execution) {
    const row = execution(a);
    // The event names the market; the integration is the Uniswap v4 one whose LPVault holds the NFT.
    const v4 = (dep.integrations ?? []).filter((i) => i.kind === "uniswap-v4");
    let integrationId = v4.length === 1 ? v4[0]!.integrationId : undefined;
    for (const i of v4) {
      const held = await ctx.db.query("positionEvents").withIndex("by_position", (q) => q.eq("chainId", chainId).eq("lpVault", i.lpVault).eq("positionKey", row.positionKey)).first();
      if (held) integrationId = i.integrationId;
    }
    await ctx.db.insert("loopExecutions", { chainId, ...row, marketId: dec(a.marketId), ...(integrationId === undefined ? {} : { integrationId }), ...stamp });
    return;
  }
  const pool = LOOP_POOL_KINDS[r.kind];
  if (pool) {
    const poolId = lower(a.poolId);
    const last = (await ctx.db.query("loopPools").withIndex("by_pool", (q) => q.eq("chainId", chainId).eq("poolId", poolId)).collect()).at(-1);
    const next = pool(a, last ?? null, address);
    if (next) await ctx.db.insert("loopPools", { chainId, poolId, ...next, blockNumber: r.blockNumber, logIndex: r.logIndex });
  }
}

/** Rows one position has at most read when its wallet is resolved (a pledge, its wallet log, fee collections, the release). */
const POSITION_ROWS_MAX = 200;

/** The wallet behind an account proxy the AaveAdapter announced on this chain, or null. */
async function walletOfAccount(ctx: MutationCtx, chainId: number, account: string | undefined): Promise<string | null> {
  if (!account) return null;
  const row = await ctx.db.query("accounts").withIndex("by_proxy", (q) => q.eq("chainId", chainId).eq("proxy", account)).first();
  return tryNormalizeWallet(row?.wallet);
}

type ExecutionRow = Omit<Doc<"loopExecutions">, "_id" | "_creationTime" | "chainId" | "integrationId" | "marketId" | "blockNumber" | "logIndex" | "txHash" | "at">;
type PoolRow = Pick<Doc<"loopPools">, "hook" | "lpVault" | "feeType" | "feeConfig">;

const MAX_UINT = ((1n << 256n) - 1n).toString(10);
/** Uniswap v4's dynamic-fee flag in a pool key's `fee`. */
const DYNAMIC_FEE_FLAG = 0x800000;
const ZERO_ADDRESS = `0x${"0".repeat(40)}`;
const totalsOf = (a: Readonly<Record<string, unknown>>) => (a.totals ?? {}) as Readonly<Record<string, unknown>>;
/** Aave reports `2^256 − 1` for an account without debt. */
const healthFactor = (t: Readonly<Record<string, unknown>>) => (dec(t.healthFactor) === MAX_UINT || dec(t.finalDebt) === "0" ? null : dec(t.healthFactor));

/** The event's wallet and debt reserve (both events carry them), each left out when the record lacks it. */
export const walletAndReserve = (a: Readonly<Record<string, unknown>>): { wallet?: string; reserveId?: string } => ({
  ...walletField(a.wallet),
  ...(a.reserveId === undefined || a.reserveId === null ? {} : { reserveId: dec(a.reserveId) }),
});

/**
 * Loop and unwind events by record kind → the execution row (contracts/src/interfaces/ILoopExecutor.sol, emitted by the
 * hook's executor: `LoopExecuted` with `Totals`, `UnwindExecuted` with `UnwindTotals`). An unwind's flash loan is not an Aave borrow: `borrowed` is 0
 * and its premium is kept as `flashPremium`, a one-time cost.
 */
export const LOOP_EXECUTION_KINDS: Readonly<Record<string, (a: Readonly<Record<string, unknown>>) => ExecutionRow>> = {
  "LoopExecutor.LoopExecuted": (a) => {
    const t = totalsOf(a);
    return {
      positionKey: lower(a.positionKey),
      ...walletAndReserve(a),
      kind: "loop",
      liquidityDelta: dec(t.liquidityAdded),
      borrowed: dec(t.borrowed),
      repaid: dec(t.repaid),
      swappedIn: dec(t.swappedIn),
      swappedOut: dec(t.swappedOut),
      refundedDebtToken: dec(t.refundedDebt),
      refundedOtherToken: dec(t.refundedOther),
      finalDebt: dec(t.finalDebt),
      healthFactorWad: healthFactor(t),
    };
  },
  "LoopExecutor.UnwindExecuted": (a) => {
    const t = totalsOf(a);
    return {
      positionKey: lower(a.positionKey),
      ...walletAndReserve(a),
      kind: executionKind(t.closed === true || t.closed === "true"),
      liquidityDelta: (-BigInt(dec(t.liquidityRemoved))).toString(10),
      borrowed: "0",
      repaid: dec(t.repaid),
      swappedIn: dec(t.swappedIn),
      swappedOut: dec(t.swappedOut),
      refundedDebtToken: dec(t.refundedDebt),
      refundedOtherToken: dec(t.refundedOther),
      finalDebt: dec(t.finalDebt),
      healthFactorWad: healthFactor(t),
      flashPremium: dec(t.premium),
    };
  },
};

/** A fee configuration event: the pool's mode and its configuration, every field a decimal string. */
const feeConfigSet = (feeType: "stable" | "volatile") => (a: Readonly<Record<string, unknown>>, last: PoolRow | null, emitter: string): PoolRow => ({
  hook: last?.hook ?? emitter,
  ...(last?.lpVault ? { lpVault: last.lpVault } : {}),
  feeType,
  feeConfig: Object.fromEntries(Object.entries((a.feeConfig ?? {}) as Readonly<Record<string, unknown>>).map(([k, x]) => [k, dec(x)])),
});

/**
 * Hooked-pool registration and fee-mode events by record kind → the pool row (null to write nothing). The indexer adds
 * the key's `hooks` to `PoolRegistered`; a hookless pool is not a Loop pool, and neither is a hooked pool without a
 * dynamic fee (its registration reverts on chain). The hook sets a pool's mode before its registration, so the
 * registration keeps the mode already set; a later configuration event changes it.
 */
export const LOOP_POOL_KINDS: Readonly<Record<string, (a: Readonly<Record<string, unknown>>, last: PoolRow | null, emitter: string) => PoolRow | null>> = {
  "UniswapV4Integration.PoolRegistered": (a, last, emitter) => {
    const hook = lower(a.hooks ?? ZERO_ADDRESS);
    if (hook === ZERO_ADDRESS || Number(dec(a.fee)) !== DYNAMIC_FEE_FLAG) return null;
    return { hook, lpVault: emitter, feeType: last?.feeType ?? null, feeConfig: last?.feeConfig ?? null };
  },
  // Uniswap's own `FeeConfigUpdated`, one indexer source per mode (VolatilePair's per-block `FeeStateUpdated` is not a
  // configuration and writes no pool row).
  "LoopHookStable.FeeConfigUpdated": feeConfigSet("stable"),
  "LoopHookVolatile.FeeConfigUpdated": feeConfigSet("volatile"),
};

/** The execution kind named by an unwind's `closed` flag. */
export const executionKind = (close: boolean): LoopExecutionKind => (close ? "close" : "deleverage");

/** Deletes the Loop rows above `throughBlock` of one chain (ingest/apply.ts `rewind`). */
export async function rewindLoopRows(ctx: MutationCtx, chainId: number, throughBlock: string): Promise<void> {
  const later = (b: string) => BigInt(b) > BigInt(throughBlock);
  const nfts = new Map<string, { chainId: number; lpVault: string; positionKey: string }>();
  for (const row of await ctx.db.query("positionEvents").withIndex("by_chain_block", (q) => q.eq("chainId", chainId)).collect()) {
    if (!later(row.blockNumber)) continue;
    nfts.set(`${row.lpVault}:${row.positionKey}`, { chainId, lpVault: row.lpVault, positionKey: row.positionKey });
    await ctx.db.delete(row._id);
  }
  for (const table of ["accountDebtEvents", "loopExecutions", "loopPools", "loopHookApprovals"] as const) {
    const rows = await ctx.db.query(table).withIndex("by_chain_block", (q) => q.eq("chainId", chainId)).collect();
    for (const row of rows) if (later(row.blockNumber)) await ctx.db.delete(row._id);
  }
  // The NFTs whose logs went: counted again from the logs left.
  for (const nft of nfts.values()) await refreshNftPledge(ctx, nft);
}
