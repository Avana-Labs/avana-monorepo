// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The one form a wallet is stored in: a lower-case 0x-prefixed 20-byte hex address. Every per-wallet row (profiles,
// intents, notifications, rewards, the import's account-keyed rows, Ask AI turns) keys on this form, so a wallet's
// rows are found with one indexed read per table.

import { codedError } from "../codedError";

const WALLET = /^0x[0-9a-f]{40}$/;

/** The wallet in its stored form; throws `INVALID_WALLET` for anything that is not a 20-byte hex address. */
export function normalizeWallet(value: unknown): string {
  const wallet = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (!WALLET.test(wallet)) throw codedError("INVALID_WALLET: expected a 20-byte hex address.");
  return wallet;
}

/** The wallet in its stored form, or null for anything else: for writers that skip the field rather than fail. */
export function tryNormalizeWallet(value: unknown): string | null {
  const wallet = typeof value === "string" ? value.trim().toLowerCase() : "";
  return WALLET.test(wallet) ? wallet : null;
}

/** The wallet field to spread into a row: `{ wallet }` when the value is a wallet, else nothing. */
export function walletField(value: unknown): { wallet?: string } {
  const wallet = tryNormalizeWallet(value);
  return wallet ? { wallet } : {};
}
