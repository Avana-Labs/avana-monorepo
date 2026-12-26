import crypto from "node:crypto"
import { ConvexHttpClient } from "convex/browser"
import { api } from "@/convex/_generated/api"
import { readActiveSiweSession } from "@/app/lib/siwe/session-store"

export const ASK_AI_GUEST_COOKIE = "avana_ask_guest"
const GUEST_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function guestCookieSecret(): string | null {
  return process.env.ASK_AI_GUEST_SECRET || process.env.CONVEX_RATE_LIMIT_SECRET || null
}

function hmac(id: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(id).digest("base64url")
}

/** Server-issued guest cookie value: `<uuid>.<hmac>` (bare `<uuid>` only when no secret is set). */
export function signGuestId(id: string, secret = guestCookieSecret()): string {
  return secret ? `${id}.${hmac(id, secret)}` : id
}

function verifySignedGuestId(value: string, secret: string): string | null {
  const dot = value.lastIndexOf(".")
  if (dot <= 0) return null
  const id = value.slice(0, dot)
  const sig = value.slice(dot + 1)
  if (!GUEST_ID_PATTERN.test(id)) return null
  const expected = Buffer.from(hmac(id, secret))
  const actual = Buffer.from(sig)
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return null
  return id
}

export function readAskGuestId(cookieHeader: string | null, secret = guestCookieSecret()): string | null {
  const value = cookieHeader
    ?.split(";")
    .map((part) => part.trim().split("="))
    .find(([name]) => name === ASK_AI_GUEST_COOKIE)?.[1]
  if (!value) return null
  // Only a server-signed cookie counts as an existing guest, so a forged valid-format UUID cannot take over another guest's chats.
  if (secret) return verifySignedGuestId(value, secret)
  if (process.env.NODE_ENV === "production") return null
  return GUEST_ID_PATTERN.test(value) ? value : null
}

export function readClientIp(request: Request) {
  // Prefer the platform-set, unforgeable client IP.
  const trusted = request.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim()
  if (trusted) return trusted
  const realIp = request.headers.get("x-real-ip")?.trim()
  if (realIp) return realIp
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
  return forwarded || "unknown"
}

/** Files a new guest session with Convex (a salted hash of the IP, never the IP). */
export async function recordGuestOrigin(
  ip: string,
  guestSubject: string,
  device?: { userAgent: string; language: string },
): Promise<void> {
  const url = process.env.NEXT_PUBLIC_CONVEX_URL
  const secret = process.env.CONVEX_RATE_LIMIT_SECRET
  if (!url || !secret) return
  try {
    await new ConvexHttpClient(url).mutation(api.askAI.recordGuestMint, { ip, secret, guestSubject, ...device })
  } catch (error) {
    console.error("[ask-ai] could not record a guest session's network for the bot guard", error)
  }
}

/** The wallet of a live sign-in session in this browser's cookies, or null. */
export async function signedInWallet(cookieHeader: string | null): Promise<string | null> {
  const value = cookieHeader
    ?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith("avana_siwe="))
    ?.slice("avana_siwe=".length)
  if (!value) return null
  return (await readActiveSiweSession(decodeURIComponent(value)))?.wallet?.toLowerCase() ?? null
}

/** At sign-in: this browser's guest messages today count on the wallet's day, done by the server so no page can skip it. */
export async function carryGuestMessagesToWallet(guestId: string, wallet: string): Promise<void> {
  const url = process.env.NEXT_PUBLIC_CONVEX_URL
  const secret = process.env.CONVEX_RATE_LIMIT_SECRET
  if (!url || !secret) return
  try {
    await new ConvexHttpClient(url).mutation(api.askAI.carryGuestMessagesAtSignIn, { secret, guestSubject: `ask-guest:${guestId}`, wallet })
  } catch (error) {
    console.error("[ask-ai] could not count a guest's messages on the signed-in wallet", error)
  }
}
