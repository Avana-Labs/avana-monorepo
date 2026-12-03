import { cookies } from "next/headers"
import { verifySiweSessionJwt } from "@/app/lib/siwe/jwt"
import { revokeSiweSession, sessionIdOf } from "@/app/lib/siwe/session-store"
import { assertSameOrigin } from "../../_lib/request-guards"

export const dynamic = "force-dynamic"

export async function POST(req: Request) {
  if (!assertSameOrigin(req)) return Response.json({ error: "origin not allowed" }, { status: 403 })

  const jar = await cookies()
  const verified = verifySiweSessionJwt(jar.get("avana_siwe")?.value ?? "")
  try {
    if (verified?.jti) await revokeSiweSession(sessionIdOf(verified.jti))
  } catch {
    return Response.json({ error: "session store unavailable" }, { status: 503, headers: { "cache-control": "no-store" } })
  }
  jar.set("avana_siwe", "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  })
  return new Response(null, { status: 204, headers: { "cache-control": "no-store" } })
}
