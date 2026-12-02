import crypto from "node:crypto"
import { cookies } from "next/headers"
import { readActiveSiweSession } from "@/app/lib/siwe/session-store"
import { readAskGuestId } from "../session/route-utils"

const NO_STORE = { "Cache-Control": "no-store, private" }
/** How long a claim proof is valid: long enough for the browser to send it to Convex. */
const CLAIM_PROOF_TTL_MS = 5 * 60 * 1000

/**
 * A proof that this browser's Ask AI guest (the signed HttpOnly cookie) and the signed-in wallet (the SIWE session
 * cookie) are the same person, so Convex can move the guest's threads to the wallet. Both identities are read from
 * HttpOnly cookies here, never from the request body; Convex checks the HMAC with the shared ASK_AI_CLAIM_SECRET.
 */
export async function POST(request: Request) {
  const secret = process.env.ASK_AI_CLAIM_SECRET
  if (!secret) return Response.json({ claim: null }, { headers: NO_STORE })
  const jar = await cookies()
  const wallet = (await readActiveSiweSession(jar.get("avana_siwe")?.value))?.wallet?.toLowerCase() ?? null
  if (!wallet) return Response.json({ error: "Sign in first." }, { status: 401, headers: NO_STORE })
  const guestId = readAskGuestId(request.headers.get("cookie"))
  if (!guestId) return Response.json({ claim: null }, { headers: NO_STORE })

  const guestSubject = `ask-guest:${guestId}`
  const expiresAt = Date.now() + CLAIM_PROOF_TTL_MS
  const proof = crypto.createHmac("sha256", secret).update(`${guestSubject}.${wallet}.${expiresAt}`).digest("hex")
  return Response.json({ claim: { guestSubject, expiresAt, proof } }, { headers: NO_STORE })
}
