import "server-only"
import crypto from "node:crypto"
import { ConvexHttpClient } from "convex/browser"
import { api } from "@/convex/_generated/api"
import { verifySiweSessionJwt } from "./jwt"

function client(): ConvexHttpClient | null {
  const url = process.env.NEXT_PUBLIC_CONVEX_URL || process.env.CONVEX_URL
  if (!url) return null
  return new ConvexHttpClient(url)
}

function secret(): string {
  return process.env.CONVEX_SESSION_SECRET ?? ""
}

function storeReady(): boolean {
  return client() !== null && secret().length >= 32
}

export function allowsStorelessSession(): boolean {
  return process.env.NODE_ENV !== "production" && !storeReady()
}

/** SHA-256 of the session JWT's `jti`: the id Convex stores and the access token carries as `sid`. */
export function sessionIdOf(jti: string): string {
  return crypto.createHash("sha256").update(jti).digest("hex")
}

export async function openSiweSession(sessionId: string, wallet: string, expiresAtMs: number): Promise<boolean> {
  const c = client()
  if (!c || !storeReady()) return false
  await c.mutation(api.siweSessions.open, { secret: secret(), sessionId, wallet, expiresAt: expiresAtMs })
  return true
}

export async function sessionIsActive(sessionId: string): Promise<boolean> {
  const c = client()
  if (!c || !storeReady()) return false
  const row = await c.query(api.siweSessions.status, { secret: secret(), sessionId })
  return row.active
}

export async function readActiveSiweSession(cookie: string | undefined) {
  const session = cookie ? verifySiweSessionJwt(cookie) : null
  if (!session) return null
  if (allowsStorelessSession()) return session
  try {
    return session.jti && await sessionIsActive(sessionIdOf(session.jti)) ? session : null
  } catch {
    return null
  }
}

export async function revokeSiweSession(sessionId: string): Promise<void> {
  const c = client()
  if (!c || !storeReady()) {
    if (allowsStorelessSession()) return
    throw new Error("session store unavailable")
  }
  await c.mutation(api.siweSessions.revoke, { secret: secret(), sessionId })
}

export async function revokeSiweWallet(sessionId: string): Promise<boolean> {
  const c = client()
  if (!c || !storeReady()) throw new Error("session store unavailable")
  const { active } = await c.mutation(api.siweSessions.revokeWallet, { secret: secret(), sessionId })
  return active
}

export async function issueSiweNonce(nonce: string, expiresAtMs: number): Promise<boolean> {
  const c = client()
  if (!c || !storeReady()) return false
  await c.mutation(api.siweSessions.issueNonce, { secret: secret(), nonce, expiresAt: expiresAtMs })
  return true
}

/** True when the nonce was live and is now deleted. Without a store, production fails closed. */
export async function consumeSiweNonce(nonce: string): Promise<boolean> {
  const c = client()
  if (!c || !storeReady()) return process.env.NODE_ENV !== "production"
  const row = await c.mutation(api.siweSessions.consumeNonce, { secret: secret(), nonce })
  return row.consumed
}
