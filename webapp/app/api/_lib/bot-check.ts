import { checkBotId } from "botid/server"
import type { BotIdProtectedPath } from "@/lib/botid-protected-routes"

/**
 * Vercel BotID's invisible check for a route in BOTID_PROTECTED_ROUTES: a 403 when the request comes from a bot, else null.
 * With `failClosed`, a check that cannot run refuses the request with a retry (503) instead of letting it through.
 */
export async function rejectBots(path: BotIdProtectedPath, options: { failClosed?: boolean } = {}): Promise<Response | null> {
  if (process.env.VERCEL !== "1") return null
  try {
    const verification = await checkBotId()
    if (!verification.isBot) return null
  } catch (error) {
    if (options.failClosed) {
      console.error(`[botid] check failed for POST ${path}; refusing the request`, error)
      return Response.json(
        { code: "bot_check_unavailable", error: "Ask AI is temporarily unavailable. Try again in a moment." },
        { status: 503, headers: { "Cache-Control": "no-store, private", "Retry-After": "5" } },
      )
    }
    console.error(`[botid] check failed for POST ${path}; letting the request through`, error)
    return null
  }
  return Response.json(
    { code: "bot_detected", error: "This request looks automated. Reload the page and try again." },
    { status: 403, headers: { "Cache-Control": "no-store, private" } },
  )
}
