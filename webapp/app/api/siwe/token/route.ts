import { cookies } from "next/headers"
import { mintConvexJwt, mintDevConvexJwt, resolveIssuer, verifySiweSessionJwt } from "@/app/lib/siwe/jwt"
import { allowsStorelessSession, sessionIdOf, sessionIsActive } from "@/app/lib/siwe/session-store"
import { assertSameOrigin } from "../../_lib/request-guards"

export const dynamic = "force-dynamic"

export async function POST(req: Request) {
  if (!assertSameOrigin(req)) return Response.json({ error: "origin not allowed" }, { status: 403 })

  const session = (await cookies()).get("avana_siwe")?.value
  const verified = session ? verifySiweSessionJwt(session) : null
  if (!verified) {
    return Response.json({ error: "session expired" }, { status: 401, headers: { "cache-control": "no-store" } })
  }

  // A session without a JWT ID (minted before revocation existed) cannot be revoked, so production refuses it.
  const sid = verified.jti ? sessionIdOf(verified.jti) : undefined
  const issuer = resolveIssuer(new URL(req.url).origin)
  if (allowsStorelessSession()) {
    const token = mintDevConvexJwt(verified.wallet, issuer)
    return Response.json({ token, wallet: verified.wallet }, { headers: { "cache-control": "no-store" } })
  }
  let active = false
  try {
    if (sid) active = await sessionIsActive(sid)
  } catch {
    return Response.json({ error: "session store unavailable" }, { status: 503, headers: { "cache-control": "no-store" } })
  }
  if (!sid || !active) {
    return Response.json({ error: "session ended" }, { status: 401, headers: { "cache-control": "no-store" } })
  }
  const token = mintConvexJwt(verified.wallet, issuer, sid)
  return Response.json({ token, wallet: verified.wallet }, { headers: { "cache-control": "no-store" } })
}
