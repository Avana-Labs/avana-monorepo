// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Points for the fee a wallet paid (1 point per $1), verified on chain: the tracker reads the receipt of a confirmed
// transaction, keeps the `FeePaid` events the Avana routers emitted for the wallet, and prices each token at the Hub
// asset's price. A router caps its fee at 25 bps of what the action moved, so points cannot be bought by sending the fee
// wallet tokens. The amount never comes from the client. Known gaps: a swap's fee is a share of the pool's output, which
// no router event names, so it earns nothing; a token that is not a Hub asset has no price here.

import type { MutationCtx } from "../_generated/server";
import { awardPoints } from "./rewards.ts";

/** keccak256("FeePaid(address,bytes4,address,uint256,address)"): wallet, action and token are indexed. */
export const FEE_PAID_TOPIC = "0xe90e28ae225cb0eb02a72908f13cad6691289e7d4d80c7cc71d8eaf9566b68d2";

export interface ReceiptLog {
  readonly address: string;
  readonly topics: readonly string[];
  readonly data: string;
}

export interface FeeTransfer {
  readonly token: string;
  /** Base units, decimal string. */
  readonly amount: string;
}

/** An address as an indexed event argument. */
export const topicOf = (address: string) => `0x${"0".repeat(24)}${address.slice(2).toLowerCase()}`;

/** The fees `routers` say `wallet` paid in `logs`, summed per token (lower-case address). */
export function feesPaid(logs: readonly ReceiptLog[], wallet: string, routers: readonly string[]): FeeTransfer[] {
  const from = topicOf(wallet);
  const own = new Set(routers.map((router) => router.toLowerCase()));
  const byToken = new Map<string, bigint>();
  for (const log of logs) {
    if (!own.has(log.address.toLowerCase())) continue;
    if (log.topics.length !== 4 || log.topics[0]?.toLowerCase() !== FEE_PAID_TOPIC || log.topics[1]?.toLowerCase() !== from) continue;
    // The amount, then the recipient.
    if (!/^0x[0-9a-fA-F]{128}$/.test(log.data)) continue;
    const token = `0x${log.topics[3]!.slice(-40).toLowerCase()}`;
    byToken.set(token, (byToken.get(token) ?? 0n) + BigInt(log.data.slice(0, 66)));
  }
  return [...byToken].map(([token, amount]) => ({ token, amount: amount.toString() }));
}

/** USD value of the transfers at the Hub assets' prices now; a token with no Hub asset adds nothing. */
export async function feeUsdOf(ctx: Pick<MutationCtx, "db">, chainId: number, transfers: readonly FeeTransfer[]): Promise<number> {
  let usd = 0;
  for (const t of transfers) {
    const asset = await ctx.db.query("hubAssets").withIndex("by_chain_underlying", (q) => q.eq("chainId", chainId).eq("underlying", t.token)).first();
    if (!asset || !/^\d+$/.test(asset.priceUsd8) || !/^\d+$/.test(t.amount)) continue;
    usd += Number((BigInt(t.amount) * BigInt(asset.priceUsd8)) / 10n ** BigInt(asset.decimals)) / 1e8;
  }
  return usd;
}

/** Awards 1 point per whole dollar of fee for the transaction, once per transaction. Returns the points awarded now. */
export async function awardFeePoints(
  ctx: Pick<MutationCtx, "db">,
  a: { wallet: string; chainId: number; txHash: string; transfers: readonly FeeTransfer[]; at: number },
): Promise<number> {
  const points = Math.floor(await feeUsdOf(ctx, a.chainId, a.transfers));
  if (points <= 0) return 0;
  const awarded = await awardPoints(ctx, { wallet: a.wallet, kind: "fee", key: `fee:${a.chainId}:${a.txHash.toLowerCase()}`, points, at: a.at });
  return awarded ? points : 0;
}
