import { connection } from "next/server"
import { getPublicJwk } from "@/app/lib/siwe/jwt"

export async function GET() {
  // Read the signing key at request time, never from a build-time prerender.
  await connection()
  return Response.json({ keys: [getPublicJwk()] }, { headers: { "cache-control": "no-store" } })
}
