// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// What every faucet function checks and reads the same way (faucetGrants.ts, faucetQueue.ts): the server's secret, the
// arguments, a grant's answer, and how many new wallets one network has had today.

import { codedError } from "../codedError";
import type { QueryCtx } from "../_generated/server";
import { hmacHex } from "./keeperHealth";

/** New wallets one network gets test funds for in a day: a script cannot empty the faucet. */
export const MAX_NEW_WALLETS_PER_NETWORK_PER_DAY = 10;
const DAY_MS = 24 * 60 * 60 * 1000;
const WALLET = /^0x[0-9a-f]{40}$/;
export const CHAIN = /^[a-z]{1,16}$/;
export const CLAIM_ID = /^[0-9a-f-]{16,64}$/;

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** The web app's server alone holds the secret; without one of 32 characters every faucet function refuses. */
export function checkSecret(secret: string): void {
  const required = process.env.CONVEX_FAUCET_SECRET;
  if (!required || required.length < 32 || !safeEqual(secret, required)) throw codedError("UNAUTHORIZED: faucet secret required");
}

export function checkWallet(wallet: string): string {
  const w = wallet.toLowerCase();
  if (!WALLET.test(w)) throw codedError("INVALID_GRANT: wallet is a 20-byte address");
  return w;
}

export function checkChainId(chainId: number): void {
  if (!Number.isSafeInteger(chainId) || chainId <= 0) throw codedError("INVALID_GRANT: chainId is a positive integer");
}

type Row = {
  chainId: number;
  chain: string;
  wallet: string;
  grantedAt?: number;
  steps?: { step: string; detail: string; txHash?: string; failed?: boolean }[];
};

/** A grant's row as the faucet answers it: the chain's name, the wallet, when it was granted and its steps. */
export const recordOf = (row: Row) => ({ chainId: row.chainId, chain: row.chain, wallet: row.wallet, grantedAt: row.grantedAt ?? 0, steps: row.steps ?? [] });

/** A line of a grant that sends something: a failed one is worth a re-run (the web app's onboarding/grant-lines.ts). */
export const isGrantLine = (name: string) => name === "gas" || name.startsWith("token ") || name.startsWith("stake ") || name.endsWith(" LP");

/** The caller's network, kept only as a salted hash. */
export const networkHashOf = async (secret: string, network: string) => (await hmacHex(secret, `faucet-network:${network.slice(0, 100)}`)).slice(0, 32);

/** True when `wallet` is new to the faucet and its network had its new wallets of the day. */
export async function networkFull(ctx: QueryCtx, wallet: string, networkHash: string): Promise<boolean> {
  if (await ctx.db.query("faucetGrants").withIndex("by_wallet", (q) => q.eq("wallet", wallet)).first()) return false;
  const today = await ctx.db
    .query("faucetGrants")
    .withIndex("by_network", (q) => q.eq("networkHash", networkHash).gte("_creationTime", Date.now() - DAY_MS))
    .collect();
  return new Set(today.map((r) => r.wallet)).size >= MAX_NEW_WALLETS_PER_NETWORK_PER_DAY;
}
