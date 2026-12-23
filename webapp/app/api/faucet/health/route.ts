import { connection } from "next/server"
import { faucetHealth } from "@/app/lib/faucet/health"
import { faucetFromEnv } from "@/app/lib/faucet/server"

/** GET /api/faucet/health: the faucet's low-balance check for Better Stack (app/lib/faucet/health.ts). */
export async function GET() {
  await connection()
  const { status, body } = await faucetHealth(() => faucetFromEnv())
  return Response.json(body, { status, headers: { "cache-control": "no-store" } })
}
