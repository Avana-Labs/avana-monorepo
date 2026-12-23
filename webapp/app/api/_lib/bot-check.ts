import { checkBotId } from "botid/server"
import type { BotIdProtectedPath } from "@/lib/botid-protected-routes"

/**
 * Vercel BotID's invisible check for a route in BOTID_PROTECTED_ROUTES: a 403 when the request comes from a bot, else
 * null. No puzzle or challenge is ever shown. Off Vercel (`next dev`, a local `next start`, tests) there is no BotID
 * service to ask, so every request passes; BotID itself also answers "human" in development. A failure to reach BotID
 * lets the request through (logged): a real person is never locked out of signing in or getting test funds.
 */
export async function rejectBots(path: BotIdProtectedPath): Promise<Response | null> {
  if (process.env.VERCEL !== "1") return null
  try {
    const verification = await checkBotId()
    if (!verification.isBot) return null
  } catch (error) {
    console.error(`[botid] check failed for POST ${path}; letting the request through`, error)
    return null
  }
  return Response.json(
    { code: "bot_detected", error: "This request looks automated. Reload the page and try again." },
    { status: 403, headers: { "Cache-Control": "no-store, private" } },
  )
}
