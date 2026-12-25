// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs

import { codedError } from "../codedError";

const WALLET = /^0x[0-9a-f]{40}$/;

/** The wallet in its stored form; throws `INVALID_WALLET` for anything that is not a 20-byte hex address. */
export function normalizeWallet(value: unknown): string {
  const wallet = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (!WALLET.test(wallet)) throw codedError("INVALID_WALLET: expected a 20-byte hex address.");
  return wallet;
}

export function tryNormalizeWallet(value: unknown): string | null {
  const wallet = typeof value === "string" ? value.trim().toLowerCase() : "";
  return WALLET.test(wallet) ? wallet : null;
}

export function walletField(value: unknown): { wallet?: string } {
  const wallet = tryNormalizeWallet(value);
  return wallet ? { wallet } : {};
}
