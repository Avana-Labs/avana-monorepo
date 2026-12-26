import crypto from "node:crypto"
import { mintAskGuestJwt, resolveIssuer } from "@/app/lib/siwe/jwt"
import { rejectBots } from "../../_lib/bot-check"
import { ASK_AI_GUEST_COOKIE, readAskGuestId, readClientIp, recordGuestOrigin, signedInWallet, signGuestId } from "./route-utils"

/** A guest Ask AI session. BotID screens bots (a new guest is refused while BotID cannot answer); a signed-in wallet asks as itself, never as a guest. No per-IP limit. */
export async function POST(request: Request) {
  const existingGuestId = readAskGuestId(request.headers.get("cookie"))
  const bot = await rejectBots("/api/ask-ai/session", { failClosed: !existingGuestId })
  if (bot) return bot
  if (await signedInWallet(request.headers.get("cookie")))
    return Response.json(
      { code: "signed_in", error: "Signed in with a wallet: Ask AI uses that." },
      { status: 409, headers: { "Cache-Control": "no-store, private" } },
    )
  const guestId = existingGuestId ?? crypto.randomUUID()
  if (!existingGuestId)
    await recordGuestOrigin(readClientIp(request), `ask-guest:${guestId}`, {
      userAgent: request.headers.get("user-agent") ?? "",
      language: request.headers.get("accept-language") ?? "",
    })
  let token: string
  try {
    token = mintAskGuestJwt(guestId, resolveIssuer(new URL(request.url).origin))
  } catch {
    // No signing key on this server (SIWE_JWT_PRIVATE_JWK), or one that does not parse: say Ask AI is not set up instead of a bare 500. The error is not logged, since a parse error can quote part of the key.
    console.error("[ask-ai] guest sessions not configured: cannot sign the guest token")
    return Response.json(
      { code: "not_configured", error: "Ask AI is not set up on this server yet. Contact Avana Support." },
      { status: 503, headers: { "Cache-Control": "no-store, private" } },
    )
  }
  const response = Response.json(
    { jwt: token, subject: `ask-guest:${guestId}` },
    { headers: { "Cache-Control": "no-store, private" } },
  )
  if (!existingGuestId) {
    response.headers.append(
      "Set-Cookie",
      `${ASK_AI_GUEST_COOKIE}=${signGuestId(guestId)}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax${
        process.env.NODE_ENV === "production" ? "; Secure" : ""
      }`,
    )
  }
  return response
}
