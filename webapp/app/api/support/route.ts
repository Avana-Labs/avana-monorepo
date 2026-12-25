import { ConvexHttpClient } from "convex/browser"
import { ConvexError } from "convex/values"
import { api } from "@/convex/_generated/api"
import { assertSameOrigin } from "../_lib/request-guards"
import { readClientIp } from "../ask-ai/session/route-utils"

/** The longest body the form can send: a 5,000-character message of 4-byte letters and its short fields. */
const MAX_BODY_CHARS = 40_000

const reply = (status: number, code: string, message: string) =>
  Response.json({ code, message }, { status, headers: { "Cache-Control": "no-store, private" } })

const text = (value: unknown) => (typeof value === "string" ? value : undefined)

/**
 * A Support Center request from a visitor without a wallet. The backend cannot see who calls it, so this route names
 * the visitor (their IP, with the server's secret) and each one has an hourly limit of their own (support.ts). Without
 * the backend's address or secret it answers `not_configured`, and the form sends straight to the backend instead.
 */
export async function POST(request: Request) {
  if (!assertSameOrigin(request)) return reply(403, "FORBIDDEN", "FORBIDDEN: same-origin requests only.")
  const url = process.env.NEXT_PUBLIC_CONVEX_URL
  const secret = process.env.CONVEX_RATE_LIMIT_SECRET
  if (!url || !secret) return reply(503, "not_configured", "Support requests are not set up on this server.")

  const raw = await request.text()
  let body: Record<string, unknown> | null = null
  try {
    const parsed: unknown = raw.length <= MAX_BODY_CHARS ? JSON.parse(raw) : null
    if (parsed && typeof parsed === "object") body = parsed as Record<string, unknown>
  } catch {
    // Answered below.
  }
  if (!body) return reply(400, "INVALID_SUPPORT_REQUEST", "INVALID_SUPPORT_REQUEST: unreadable request.")

  try {
    const result = await new ConvexHttpClient(url).mutation(api.support.submitSupportRequest, {
      category: text(body.category) ?? "",
      categoryLabel: text(body.categoryLabel),
      topic: text(body.topic) ?? "",
      topicLabel: text(body.topicLabel),
      message: text(body.message) ?? "",
      userAgent: request.headers.get("user-agent") ?? undefined,
      visitor: { ip: readClientIp(request), secret },
    })
    return Response.json(result, { headers: { "Cache-Control": "no-store, private" } })
  } catch (error) {
    const data = error instanceof ConvexError ? (error.data as { code?: unknown; message?: unknown }) : null
    if (data && typeof data.code === "string" && data.code !== "UNAUTHORIZED") {
      return reply(data.code === "RATE_LIMITED" ? 429 : 400, data.code, text(data.message) ?? data.code)
    }
    console.error("[support] could not store a visitor's request", error)
    return reply(502, "SUPPORT_FAILED", "SUPPORT_FAILED: the request was not stored.")
  }
}
