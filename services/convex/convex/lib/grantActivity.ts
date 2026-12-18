// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The faucet's grant as Activity rows (`walletActivity`, kind "grant"): one row per step that sent a transaction (gas,
// each token, each LP), so the wallet's feed lists the test funds it received. A row already stored is left as it is.

import type { MutationCtx } from "../_generated/server";

export interface GrantStep {
  readonly step: string;
  readonly detail: string;
  readonly txHash?: string;
  readonly failed?: boolean;
}

const TX = /^0x[0-9a-fA-F]{64}$/;

/** "100 USDC (100000000 units) sent" → ["100", "USDC"]; "topped up to 0.05 ETH (…)" → ["0.05", "ETH"]. */
function amountOf(s: GrantStep): { amount?: string; symbol: string } {
  const token = /^([\d.,]+) (\S+) \(/.exec(s.detail);
  if (token) return { amount: token[1], symbol: token[2]! };
  // An LP step ("Uniswap v4 LP"): its pair from "up to 500 USDC + 500 USDT", so the row reads "USDC/USDT LP", never "ETH".
  const lp = / LP$/.test(s.step) ? /up to [\d.,]+ (\S+) \+ [\d.,]+ (\S+)/.exec(s.detail) : null;
  if (lp) return { symbol: `${lp[1]}/${lp[2]} LP` };
  const gas = /topped up to ([\d.]+) ETH/.exec(s.detail);
  if (gas) return { amount: gas[1], symbol: "ETH" };
  return { symbol: s.step.replace(/^\w/, (c) => c.toUpperCase()) };
}

/** Writes the grant rows of `steps` for the wallet; returns how many were written. */
export async function recordGrantActivity(ctx: Pick<MutationCtx, "db">, chainId: number, wallet: string, steps: readonly GrantStep[], at: number): Promise<number> {
  const deployment = await ctx.db.query("deployments").withIndex("by_chain", (q) => q.eq("chainId", chainId)).unique();
  const explorer = deployment?.explorerUrl?.replace(/\/$/, "");
  let written = 0;
  for (const [i, s] of steps.entries()) {
    if (s.failed || !s.txHash || !TX.test(s.txHash)) continue;
    const key = `grant:${chainId}:${s.txHash.toLowerCase()}:${i}`;
    if (await ctx.db.query("walletActivity").withIndex("by_key", (q) => q.eq("key", key)).unique()) continue;
    const { amount, symbol } = amountOf(s);
    await ctx.db.insert("walletActivity", {
      wallet,
      chainId,
      key,
      txHash: s.txHash.toLowerCase(),
      at,
      kind: "grant",
      amountLabel: "—",
      ...(amount ? { tokenAmountLabel: `${amount} ${symbol}` } : {}),
      tokenSymbol: symbol,
      walletLabel: `${wallet.slice(0, 6)}…${wallet.slice(-4)}`,
      txHashShort: s.txHash.slice(0, 10).toLowerCase(),
      ...(explorer ? { href: `${explorer}/tx/${s.txHash.toLowerCase()}` } : {}),
    });
    written++;
  }
  return written;
}
