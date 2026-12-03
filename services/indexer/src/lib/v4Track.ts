// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The stored side of the donation attribution (src/lib/donations.ts): each listed Uniswap v4 pool's tracked tick and
// active liquidity, the pledged NFTs it holds, and their rebuilt liquidity.

import type { Context } from "ponder:registry";
import schema from "ponder:schema";
import { type PledgedNft, type PoolTrack, UNANCHORED } from "./donations.ts";

export type PledgedRef = { readonly lpVault: `0x${string}`; readonly positionKey: `0x${string}` };

const lower = (x: string) => x.toLowerCase() as `0x${string}`;

export async function loadTrack(context: Context, chainId: number, poolId: `0x${string}`): Promise<PoolTrack & { readonly pledged: readonly PledgedRef[] }> {
  const row = await context.db.find(schema.v4PoolTrack, { chainId, poolId: lower(poolId) });
  if (!row) return { ...UNANCHORED, pledged: [] };
  return { tick: row.tick ?? null, activeLiquidity: row.activeLiquidity, anchored: row.anchored, pledged: row.pledged as PledgedRef[] };
}

export async function saveTrack(context: Context, chainId: number, poolId: `0x${string}`, t: PoolTrack & { readonly pledged: readonly PledgedRef[] }, block: bigint): Promise<void> {
  const values = { tick: t.tick, activeLiquidity: t.activeLiquidity, anchored: t.anchored, pledged: t.pledged.map((p) => ({ lpVault: lower(p.lpVault), positionKey: lower(p.positionKey) })), lastBlock: block };
  await context.db.insert(schema.v4PoolTrack).values({ chainId, poolId: lower(poolId), ...values }).onConflictDoUpdate(values);
}

const same = (a: PledgedRef, b: PledgedRef) => a.lpVault.toLowerCase() === b.lpVault.toLowerCase() && a.positionKey.toLowerCase() === b.positionKey.toLowerCase();

/** Adds (or, with `held` false, removes) a pledged NFT in its pool's track. */
export async function setPledged(context: Context, chainId: number, poolId: `0x${string}`, ref: PledgedRef, held: boolean, block: bigint): Promise<void> {
  const t = await loadTrack(context, chainId, poolId);
  const rest = t.pledged.filter((p) => !same(p, ref));
  await saveTrack(context, chainId, poolId, { ...t, pledged: held ? [...rest, ref] : rest }, block);
}

/** The pledged NFTs of a pool with what the attribution needs from their position rows. */
export async function pledgedNfts(context: Context, chainId: number, refs: readonly PledgedRef[]): Promise<PledgedNft[]> {
  const out: PledgedNft[] = [];
  for (const ref of refs) {
    const row = await context.db.find(schema.position, { chainId, lpVault: ref.lpVault, positionKey: ref.positionKey });
    if (!row || !row.held) continue;
    out.push({
      lpVault: lower(ref.lpVault),
      positionKey: lower(ref.positionKey),
      tickLower: row.tickLower ?? null,
      tickUpper: row.tickUpper ?? null,
      liquidity: row.liquidity,
      poolLiquidity: row.poolLiquidity ?? null,
    });
  }
  return out;
}
