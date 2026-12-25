import { fetchSiweAccessToken, getSiweSession } from "@/app/lib/siwe/auth-store"

/** The bounds services/convex/convex/support.ts enforces; the form checks them first so a send never fails on them. */
export const SUPPORT_MESSAGE_MIN = 10
export const SUPPORT_MESSAGE_MAX = 5000

export type SupportRequestPayload = {
  category: string
  categoryLabel?: string
  topic: string
  topicLabel?: string
  message: string
}

export class SupportUnavailableError extends Error {
  constructor() {
    super("SUPPORT_UNAVAILABLE: this build has no Convex deployment.")
    this.name = "SupportUnavailableError"
  }
}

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
  throw Object.assign(new Error(body?.message ?? `Support request failed (${response.status})`), {
    data: { code: body?.code },
  })
}

const ENDED_SESSION_CODES = new Set(["SESSION_ENDED", "UNAUTHENTICATED", "INVALID_WALLET"])

/** The request goes to this build's Convex deployment in every network mode, over its own HTTP call rather than the page's Convex client: in the Sandbox that client is answered by the in-tab engine, and a chain mode without a deployment gets an offline one, so a request sent through either would never reach the team. */
export async function submitSupportRequest(payload: SupportRequestPayload): Promise<{ id: string }> {
  const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL
  if (!convexUrl || !/^https?:\/\//.test(convexUrl)) throw new SupportUnavailableError()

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
    // A session ended elsewhere (signed out on another device) must not keep the message from the team: send it again without the wallet.
    if (!ENDED_SESSION_CODES.has(supportErrorCode(error) ?? "")) throw error
    client.clearAuth()
    return sendWithoutWallet()
  }
}
