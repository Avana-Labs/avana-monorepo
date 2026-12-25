import { fetchSiweAccessToken, getSiweSession } from "@/app/lib/siwe/auth-store"

/** The bounds services/convex/convex/support.ts enforces; the form checks them first so a send never fails on them. */
export const SUPPORT_MESSAGE_MIN = 10
export const SUPPORT_MESSAGE_MAX = 5000

/** What the Support Center form sends; the backend validates and stores it in `supportRequests`. */
export type SupportRequestPayload = {
  category: string
  categoryLabel?: string
  topic: string
  topicLabel?: string
  message: string
}

/** This build has no Convex deployment, so there is nowhere to send a request. */
export class SupportUnavailableError extends Error {
  constructor() {
    super("SUPPORT_UNAVAILABLE: this build has no Convex deployment.")
    this.name = "SupportUnavailableError"
  }
}

/** The `code` of a coded backend error (services/convex codedError.ts), or null for any other failure. */
export function supportErrorCode(error: unknown): string | null {
  const data = typeof error === "object" && error !== null ? (error as { data?: unknown }).data : undefined
  const code = typeof data === "object" && data !== null ? (data as { code?: unknown }).code : undefined
  return typeof code === "string" ? code : null
}

/** Sends through /api/support; null where that server has no secret to name the visitor with (local development). */
async function submitAsVisitor(payload: SupportRequestPayload): Promise<{ id: string } | null> {
  const response = await fetch("/api/support", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  })
  if (response.status === 503) return null
  const body = (await response.json().catch(() => null)) as { id?: string; code?: string; message?: string } | null
  if (response.ok && body?.id) return { id: body.id }
  // The same shape as a coded backend error, so `supportErrorCode` reads both.
  throw Object.assign(new Error(body?.message ?? `Support request failed (${response.status})`), {
    data: { code: body?.code },
  })
}

/** Codes the backend gives a wallet session it no longer accepts. */
const ENDED_SESSION_CODES = new Set(["SESSION_ENDED", "UNAUTHENTICATED", "INVALID_WALLET"])

/**
 * Sends a Support Center request to the Avana backend (services/convex support.ts); resolves once it is stored.
 *
 * The request goes to this build's Convex deployment in every network mode, over its own HTTP call rather than the
 * page's Convex client: in the Sandbox that client is answered by the in-tab engine, and a chain mode without a
 * deployment gets an offline one, so a request sent through either would never reach the team. A visitor signed in
 * with a wallet sends with their session token and is recorded under that wallet; anyone else sends through
 * /api/support, which gives each visitor an hourly limit of their own.
 */
export async function submitSupportRequest(payload: SupportRequestPayload): Promise<{ id: string }> {
  const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL
  if (!convexUrl || !/^https?:\/\//.test(convexUrl)) throw new SupportUnavailableError()

  // Loaded on send, so the page itself does not carry the Convex client.
  const [{ ConvexHttpClient }, { api }] = await Promise.all([
    import("convex/browser"),
    import("@/convex/_generated/api"),
  ])
  const client = new ConvexHttpClient(convexUrl)
  const args = { ...payload, userAgent: typeof navigator === "undefined" ? undefined : navigator.userAgent }

  const token = getSiweSession() ? await fetchSiweAccessToken() : null
  const sendWithoutWallet = async () =>
    (await submitAsVisitor(payload)) ?? (await client.mutation(api.support.submitSupportRequest, args))
  if (!token) return sendWithoutWallet()

  client.setAuth(token)
  try {
    return await client.mutation(api.support.submitSupportRequest, args)
  } catch (error) {
    // A session ended elsewhere (signed out on another device) must not keep the message from the team: send it
    // again without the wallet. Any other failure is the caller's to show.
    if (!ENDED_SESSION_CODES.has(supportErrorCode(error) ?? "")) throw error
    client.clearAuth()
    return sendWithoutWallet()
  }
}
