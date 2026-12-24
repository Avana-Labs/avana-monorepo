// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
/**
 * Wallet-scoped authorization for the per-wallet app features (preferences, support requests,
 * Ask AI). Every query/mutation that touches wallet-specific state derives the wallet from the
 * AUTHENTICATED identity (ctx.auth) and compares it to the requested wallet — a client-passed
 * wallet is never trusted on its own.
 *
 * The identity comes from the SIWE→JWT issuer registered in `auth.config.ts`: the controlling
 * wallet is the JWT `subject` (or a `wallet` claim). Protocol data never needs it.
 */

import { codedError } from "./codedError"
import type { UserIdentity } from "convex/server"
import type { MutationCtx, QueryCtx } from "./_generated/server"

type AnyCtx = Pick<QueryCtx | MutationCtx, "auth">
type SessionCtx = Pick<QueryCtx | MutationCtx, "auth" | "db">

function identityWallet(identity: UserIdentity | null): string | null {
  if (!identity) return null
  if (identity.subject.startsWith("ask-guest:")) return null
  const raw = typeof identity.wallet === "string" ? identity.wallet : identity.subject
  return raw ? raw.toLowerCase() : null
}

export async function getAuthedWallet(ctx: AnyCtx): Promise<string | null> {
  return identityWallet(await ctx.auth.getUserIdentity())
}

export async function getAuthSubject(ctx: AnyCtx): Promise<string | null> {
  const identity = await ctx.auth.getUserIdentity()
  return identity?.subject ?? null
}

/** Require a current session for the requested wallet. */
export async function requireWalletSession(ctx: SessionCtx, requestedWallet: string): Promise<string> {
  const authed = await getSessionWallet(ctx)
  if (!authed) {
    throw codedError("UNAUTHENTICATED: connect a wallet and sign in.")
  }
  if (authed !== requestedWallet.toLowerCase()) {
    throw codedError("WALLET_MISMATCH: cannot read or mutate a wallet you do not control.")
  }
  return authed
}

const LOOPBACK_ISSUER = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\/*$/

/**
 * Whether a wallet token may stand without a session row: only on a backend whose tokens come from a local origin
 * (`SIWE_JWT_ISSUER`, unset in convex-test; auth.config.ts then takes tokens from http://localhost:3000 alone). A
 * deployed backend names its public origin there, so it refuses them with nothing more to set.
 */
function allowsSessionlessWallets(): boolean {
  const issuer = process.env.SIWE_JWT_ISSUER
  return issuer === undefined || LOOPBACK_ISSUER.test(issuer)
}

/** Validate browser wallet sessions. Guest Ask AI identities have no SIWE row, nor do development tokens on a local backend. */
export async function getSessionIdentity(ctx: SessionCtx): Promise<UserIdentity | null> {
  const identity = await ctx.auth.getUserIdentity()
  const wallet = identityWallet(identity)
  if (!identity || !wallet) return identity
  const { sid, scope } = identity
  // Unscoped identities are used by Convex-test contexts. The SIWE issuer always sets a scope.
  if (sid === undefined && (scope === undefined || scope === "wallet-dev") && allowsSessionlessWallets()) return identity
  const row = typeof sid === "string" ? await ctx.db.query("siweSessions").withIndex("by_session", (q) => q.eq("sessionId", sid)).unique() : null
  if (!row || row.wallet !== wallet || row.revokedAt !== undefined || row.expiresAt <= Date.now()) {
    throw codedError("SESSION_ENDED: sign in again.")
  }
  return identity
}

export async function getSessionWallet(ctx: SessionCtx): Promise<string | null> {
  return identityWallet(await getSessionIdentity(ctx))
}

/** Whether the caller's own session is this wallet's. An ended session, a guest and no sign-in are all "no", never an error. */
export async function isSessionWallet(ctx: SessionCtx, wallet: string): Promise<boolean> {
  try {
    return (await getSessionWallet(ctx)) === wallet.toLowerCase()
  } catch {
    return false
  }
}
