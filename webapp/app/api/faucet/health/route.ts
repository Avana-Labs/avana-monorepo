import { connection } from "next/server"
import { faucetHealth } from "@/app/lib/faucet/health"
import { faucetFromEnv } from "@/app/lib/faucet/server"

/**
 * GET /api/faucet/health: the faucet's low-balance check for Better Stack (app/lib/faucet/health.ts). Anyone can open it,
 * so it answers only yes or no; what runs low is in the server's log.
 */
export async function GET() {
  await connection()
  const { status, body } = await faucetHealth(() => faucetFromEnv())
  if (status !== 200) console.warn(`faucet health: ${String(body.error ?? "not ok")}`)
  return Response.json({ ok: status === 200 }, { status, headers: { "cache-control": "no-store" } })
}
