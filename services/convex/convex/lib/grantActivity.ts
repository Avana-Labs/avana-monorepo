// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The faucet's grant as Activity rows (`walletActivity`, kind "grant"): one row per step that sent a transaction (gas,
// each token, each LP), so the wallet's feed lists the test funds it received. A stored row is rewritten only when its
// step now reads better (a row from before 18 Dec named an LP "Uniswap v4 LP", with no amount).

import type { MutationCtx } from "../_generated/server";
import { compactUsd } from "./format.ts";

export interface GrantStep {
  readonly step: string;
  readonly detail: string;
  readonly txHash?: string;
  readonly failed?: boolean;
}

const TX = /^0x[0-9a-fA-F]{64}$/;

/** "100 USDC (100000000 units) sent" → ["100", "USDC"]; "topped up to 0.025 ETH (…)" → ["0.025", "ETH"]. */
function amountOf(s: GrantStep): { amount?: string; symbol: string; usd?: number } {
  const token = /^([\d.,]+) (\S+) \(/.exec(s.detail);
  if (token) return { amount: token[1], symbol: token[2]! };
  // An LP step ("Uniswap v4 LP"): its pair and value from "up to 1000 USDC + 1000 USDT ($1,000 each)", so the row reads
  // "USDC/USDT LP" and $2,000, never "ETH" and "—".
  const lp = / LP$/.test(s.step) ? /up to [\d.,]+ (\S+) \+ [\d.,]+ (\S+)/.exec(s.detail) : null;
  if (lp) {
    const each = Number(/\(\$([\d,]+(?:\.\d+)?) each\)/.exec(s.detail)?.[1]?.replace(/,/g, "") ?? Number.NaN);
    return { symbol: `${lp[1]}/${lp[2]} LP`, ...(each > 0 ? { usd: each * 2 } : {}) };
  }
  const gas = /topped up to ([\d.]+) ETH/.exec(s.detail);
  if (gas) return { amount: gas[1], symbol: "ETH" };
  return { symbol: s.step.replace(/^\w/, (c) => c.toUpperCase()) };
}

/** The chain's block explorer. The deployment row is large: a mutation that records many wallets reads it once. */
export async function grantExplorer(ctx: Pick<MutationCtx, "db">, chainId: number): Promise<string | undefined> {
  const deployment = await ctx.db.query("deployments").withIndex("by_chain", (q) => q.eq("chainId", chainId)).unique();
  return deployment?.explorerUrl?.replace(/\/$/, "");
}

/**
 * Writes the grant rows of `steps` for the wallet; returns how many were written or corrected. `known` is the explorer a
 * caller already read and the names of the only steps that are new.
 */
export async function recordGrantActivity(
  ctx: Pick<MutationCtx, "db">,
  chainId: number,
  wallet: string,
  steps: readonly GrantStep[],
  at: number,
  known?: { readonly explorer: string | undefined; readonly only: ReadonlySet<string> },
): Promise<number> {
  const explorer = known ? known.explorer : await grantExplorer(ctx, chainId);
  let written = 0;
  for (const [i, s] of steps.entries()) {
    if (s.failed || !s.txHash || !TX.test(s.txHash) || (known && !known.only.has(s.step))) continue;
    const key = `grant:${chainId}:${s.txHash.toLowerCase()}:${i}`;
    const { amount, symbol, usd } = amountOf(s);
    const shown = {
      amountLabel: usd === undefined ? "—" : compactUsd(usd),
      ...(usd === undefined ? {} : { amountUsd: usd }),
      ...(amount ? { tokenAmountLabel: `${amount} ${symbol}` } : {}),
      tokenSymbol: symbol,
    };
    const stored = await ctx.db.query("walletActivity").withIndex("by_key", (q) => q.eq("key", key)).unique();
    if (stored) {
      if (stored.tokenSymbol === symbol && stored.amountLabel === shown.amountLabel) continue;
      await ctx.db.patch(stored._id, shown);
      written++;
      continue;
    }
    await ctx.db.insert("walletActivity", {
      wallet,
      chainId,
      key,
      txHash: s.txHash.toLowerCase(),
      at,
      kind: "grant",
      ...shown,
      walletLabel: `${wallet.slice(0, 6)}…${wallet.slice(-4)}`,
      txHashShort: s.txHash.slice(0, 10).toLowerCase(),
      ...(explorer ? { href: `${explorer}/tx/${s.txHash.toLowerCase()}` } : {}),
    });
    written++;
  }
  return written;
}
