// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Chart series by scope and the AMM pools the indexer follows. One table holds every bucket of every scope
// (`@avana/services-common/series`); the series export serves closed buckets to Convex.

import { index, onchainTable, primaryKey } from "ponder";

/**
 * One bucket of one scope. Sampled scopes (Hub asset, Spoke slice, market, market debt, position) are written once,
 * by the first sample block in the bucket; pool buckets accumulate every swap, mint and burn by their merge rules.
 */
export const seriesPoint = onchainTable(
  "series_point",
  (t) => ({
    chainId: t.integer().notNull(),
    scopeKind: t.text().notNull(),
    scopeKey: t.text().notNull(),
    /** "hour" or "day". */
    resolution: t.text().notNull(),
    bucketStart: t.integer().notNull(),
    /** First second after the bucket; the export serves a bucket once this is at or before the finalized block's time. */
    bucketEnd: t.integer().notNull(),
    /** Block of the sample, or of the last log merged into a summed bucket. */
    blockNumber: t.bigint().notNull(),
    /** Metric → decimal string. */
    values: t.json().notNull(),
  }),
  (table) => ({
    pk: primaryKey({ columns: [table.chainId, table.scopeKind, table.scopeKey, table.resolution, table.bucketStart] }),
    endIdx: index().on(table.chainId, table.bucketEnd),
  }),
);

/** Each pool a listed pair of markets uses, from `RiskModule.PoolListed`; the swap handler reads its fee here. */
export const ammPool = onchainTable(
  "amm_pool",
  (t) => ({
    chainId: t.integer().notNull(),
    pool: t.hex().notNull(),
    integrationId: t.integer().notNull(),
    /** Fee in pips; for a dynamic-fee pool the value read at the last sample block. */
    feePips: t.integer().notNull(),
    /** Block of the `PoolListed` naming the pool: logs before it come from the history endpoint. */
    listedBlock: t.bigint().notNull(),
    lastBlock: t.bigint().notNull(),
  }),
  (table) => ({ pk: primaryKey({ columns: [table.chainId, table.pool] }) }),
);

/**
 * Each Uniswap v4 pool a listed pair of markets names by PoolId (the pool key of a Uniswap v4 integration), from
 * `RiskModule.PoolListed`. The PoolManager handlers write series only for these pools; each swap carries its own fee.
 */
export const ammPoolId = onchainTable(
  "amm_pool_id",
  (t) => ({
    chainId: t.integer().notNull(),
    poolId: t.hex().notNull(),
    integrationId: t.integer().notNull(),
    /** Block of the `PoolListed` naming the pool. */
    listedBlock: t.bigint().notNull(),
    lastBlock: t.bigint().notNull(),
  }),
  (table) => ({ pk: primaryKey({ columns: [table.chainId, table.poolId] }) }),
);

/**
 * Each approved LoopHook's executor (`EXECUTOR()`, read when the hook is approved and checked against the executor's
 * `HOOK()`): the LoopExecutor source matches its events by topic, and only these addresses' logs are kept.
 */
export const loopExecutor = onchainTable(
  "loop_executor",
  (t) => ({
    chainId: t.integer().notNull(),
    executor: t.hex().notNull(),
    hook: t.hex().notNull(),
    lpVault: t.hex().notNull(),
    approvedBlock: t.bigint().notNull(),
  }),
  (table) => ({ pk: primaryKey({ columns: [table.chainId, table.executor] }) }),
);

/**
 * The swap fees of the latest transaction that swapped in each listed Uniswap v4 pool (one row per pool, replaced by
 * the next transaction): a loop or unwind log later in the same transaction reads its own swaps' fees here.
 */
export const v4TxSwapFee = onchainTable(
  "v4_tx_swap_fee",
  (t) => ({
    chainId: t.integer().notNull(),
    poolId: t.hex().notNull(),
    txHash: t.hex().notNull(),
    fee0: t.bigint().notNull(),
    fee1: t.bigint().notNull(),
  }),
  (table) => ({ pk: primaryKey({ columns: [table.chainId, table.poolId] }) }),
);

/**
 * The tick and active liquidity of each listed Uniswap v4 pool, rebuilt in log order (src/lib/donations.ts), and the
 * pledged NFTs of the pool: what a `Donate` is attributed with. `anchored` once a `Swap` has reported both.
 */
export const v4PoolTrack = onchainTable(
  "v4_pool_track",
  (t) => ({
    chainId: t.integer().notNull(),
    poolId: t.hex().notNull(),
    tick: t.integer(),
    activeLiquidity: t.bigint().notNull(),
    anchored: t.boolean().notNull(),
    /** `[{ lpVault, positionKey }]` of the positions pledged in this pool and still held. */
    pledged: t.json().notNull(),
    lastBlock: t.bigint().notNull(),
  }),
  (table) => ({ pk: primaryKey({ columns: [table.chainId, table.poolId] }) }),
);

/**
 * Token amounts each Uniswap v4 pool holds (src/lib/v4Tvl.ts), followed from its `Initialize` for a hooked pool, and
 * from its listing for a listed pool initialized earlier or without a hook (then `complete` is false: its earlier
 * liquidity is unknown). The listed pools' amounts go to their pool series as `tvl0` and `tvl1`.
 */
export const v4PoolTvl = onchainTable(
  "v4_pool_tvl",
  (t) => ({
    chainId: t.integer().notNull(),
    poolId: t.hex().notNull(),
    sqrtPriceX96: t.bigint(),
    amount0: t.bigint().notNull(),
    amount1: t.bigint().notNull(),
    complete: t.boolean().notNull(),
    lastBlock: t.bigint().notNull(),
  }),
  (table) => ({ pk: primaryKey({ columns: [table.chainId, table.poolId] }) }),
);
