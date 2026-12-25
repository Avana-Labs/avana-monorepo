// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
/** Per-identity write throttle for wallet mutations. */
import { codedError } from "./codedError"
import { RateLimiter } from "@convex-dev/rate-limiter"
import { components } from "./_generated/api"
import type { MutationCtx } from "./_generated/server"
import { requireWalletSession } from "./walletAuth"

const writeRateLimiter = new RateLimiter(components.rateLimiter, {
  perIdentityWrite: { kind: "token bucket", rate: 300, period: 60_000, capacity: 300 },
})

/** Consume one write token for `key` (e.g. `wallet:0x…` or `subject:…`); throw when the bucket is dry. */
export async function consumeWriteBudget(ctx: MutationCtx, key: string): Promise<void> {
  let allowed: boolean
  try {
    allowed = (await writeRateLimiter.limit(ctx, "perIdentityWrite", { key })).ok
  } catch {
    // Fail OPEN when the rate-limiter component is unavailable (unit tests that don't register it, or a transient component error): this is a generous anti-spray ceiling, not a security boundary, so it must never turn a legit write into an error.
    allowed = true
  }
  if (!allowed) {
    throw codedError("RATE_LIMITED: too many writes in a short window; please retry shortly.")
  }
}

/** `requireWalletSession` + a per-wallet write throttle. */
export async function requireWalletForWrite(ctx: MutationCtx, requestedWallet: string): Promise<string> {
  const wallet = await requireWalletSession(ctx, requestedWallet)
  await consumeWriteBudget(ctx, `wallet:${wallet}`)
  return wallet
}
