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

/** Validate browser wallet sessions. Guest Ask AI identities and explicitly scoped development tokens have no SIWE row. */
export async function getSessionIdentity(ctx: SessionCtx): Promise<UserIdentity | null> {
  const identity = await ctx.auth.getUserIdentity()
  const wallet = identityWallet(identity)
  if (!identity || !wallet) return identity
  const { sid, scope } = identity
  // Unscoped identities are used by internal and Convex-test contexts. The SIWE issuer always sets a scope.
  if (sid === undefined && (scope === undefined || scope === "wallet-dev")) return identity
  const row = typeof sid === "string" ? await ctx.db.query("siweSessions").withIndex("by_session", (q) => q.eq("sessionId", sid)).unique() : null
  if (!row || row.wallet !== wallet || row.revokedAt !== undefined || row.expiresAt <= Date.now()) {
    throw codedError("SESSION_ENDED: sign in again.")
  }
  return identity
}

export async function getSessionWallet(ctx: SessionCtx): Promise<string | null> {
  return identityWallet(await getSessionIdentity(ctx))
}
