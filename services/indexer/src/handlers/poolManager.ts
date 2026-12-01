// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Swap, ModifyLiquidity and Donate of the chain's Uniswap v4 PoolManager, for pools a market lists by poolId
// (`amm_pool_id`), into the same pool series fields as a concentrated-liquidity pool, keyed `chainId:poolId`. Logs of
// other pools are dropped. Like pool logs, these are not written to `event_log`.
// A donation adds to the pool's `donations*` (never `fees*`), and its verified share of each pledged NFT in range goes
// to that NFT's `nft` series (src/lib/donations.ts); the tick and active liquidity it is split with are rebuilt here
// from every Swap and ModifyLiquidity of the pool.

import { type DecimalString, scopeKey } from "@avana/services-common";
import { type Context, ponder } from "ponder:registry";
import schema from "ponder:schema";
import { attributeDonation, trackModify, trackSwap } from "../lib/donations.ts";
import { donateValues, liquidityDeltaValues, poolManagerSwapArgs, swapValues } from "../lib/poolSeries.ts";
import { writeObservation } from "../lib/seriesWrite.ts";
import { loadTrack, pledgedNfts, saveTrack } from "../lib/v4Track.ts";

type Event = { args: { id: `0x${string}` }; block: { number: bigint; timestamp: bigint } };

/** The pool's id when a market lists it, else null (its logs are dropped). */
async function listed(event: Event, context: Context): Promise<`0x${string}` | null> {
  const poolId = event.args.id.toLowerCase() as `0x${string}`;
  return (await context.db.find(schema.ammPoolId, { chainId: context.chain.id, poolId })) ? poolId : null;
}

async function write(event: Event, context: Context, kind: "pool" | "nft", key: string, values: Record<string, DecimalString>): Promise<void> {
  await writeObservation(context, { chainId: context.chain.id, kind, key, timestamp: Number(event.block.timestamp), blockNumber: event.block.number, values });
}

ponder.on("UniswapV4PoolManager:Swap", async ({ event, context }) => {
  const poolId = await listed(event, context);
  if (!poolId) return;
  const chainId = context.chain.id;
  const { amount0, amount1, sqrtPriceX96, liquidity, tick, fee } = event.args;
  const values = swapValues(poolManagerSwapArgs({ amount0, amount1, sqrtPriceX96, liquidity, tick: Number(tick) }), Number(fee));
  await write(event, context, "pool", scopeKey(chainId, poolId), values);
  // The transaction's swap fees in this pool, for a loop or unwind log later in the same transaction (handlers/loop.ts).
  const txHash = event.transaction.hash;
  const [fee0, fee1] = [BigInt(values.fees0!), BigInt(values.fees1!)];
  await context.db
    .insert(schema.v4TxSwapFee)
    .values({ chainId, poolId, txHash, fee0, fee1 })
    .onConflictDoUpdate((row) => (row.txHash.toLowerCase() === txHash.toLowerCase() ? { fee0: row.fee0 + fee0, fee1: row.fee1 + fee1 } : { txHash, fee0, fee1 }));
  const t = await loadTrack(context, chainId, poolId);
  await saveTrack(context, chainId, poolId, { ...trackSwap(t, Number(tick), liquidity), pledged: t.pledged }, event.block.number);
});

ponder.on("UniswapV4PoolManager:ModifyLiquidity", async ({ event, context }) => {
  const poolId = await listed(event, context);
  if (!poolId) return;
  const chainId = context.chain.id;
  const { tickLower, tickUpper, liquidityDelta, salt } = event.args;
  const v = liquidityDeltaValues(liquidityDelta);
  if (v) await write(event, context, "pool", scopeKey(chainId, poolId), v);
  if (liquidityDelta === 0n) return;
  const t = await loadTrack(context, chainId, poolId);
  await saveTrack(context, chainId, poolId, { ...trackModify(t, Number(tickLower), Number(tickUpper), liquidityDelta), pledged: t.pledged }, event.block.number);
  // A pledged NFT's own position: the PositionManager's salt is the token ID, the LPVault's position key.
  for (const ref of t.pledged.filter((p) => p.positionKey.toLowerCase() === salt.toLowerCase())) {
    const key = { chainId, lpVault: ref.lpVault, positionKey: ref.positionKey };
    const row = await context.db.find(schema.position, key);
    if (!row || !row.held || row.tickLower !== Number(tickLower) || row.tickUpper !== Number(tickUpper)) continue;
    await context.db.update(schema.position, key).set({ poolLiquidity: (row.poolLiquidity ?? 0n) + liquidityDelta });
  }
});

ponder.on("UniswapV4PoolManager:Donate", async ({ event, context }) => {
  const poolId = await listed(event, context);
  if (!poolId) return;
  const chainId = context.chain.id;
  const { amount0, amount1 } = event.args;
  const t = await loadTrack(context, chainId, poolId);
  const split = attributeDonation(t, await pledgedNfts(context, chainId, t.pledged), amount0, amount1);
  const unverified = split.unverified.length > 0;
  await write(event, context, "pool", scopeKey(chainId, poolId), { ...donateValues(amount0, amount1), ...(unverified ? { donatesUnverified: "1" } : {}) });
  for (const s of split.verified) {
    await write(event, context, "nft", scopeKey(chainId, s.lpVault, s.positionKey), { donations0: s.amount0.toString(10), donations1: s.amount1.toString(10) });
  }
  for (const u of split.unverified) await write(event, context, "nft", scopeKey(chainId, u.lpVault, u.positionKey), { donatesUnverified: "1" });
});
