import { connection } from "next/server"
import { faucetHealth } from "@/app/lib/faucet/health"
import { faucetFromEnv } from "@/app/lib/faucet/server"

export async function GET() {
  await connection()
  const { status, body } = await faucetHealth(() => faucetFromEnv())
  if (status !== 200) console.warn(`faucet health: ${String(body.error ?? "not ok")}`)
  return Response.json({ ok: status === 200 }, { status, headers: { "cache-control": "no-store" } })
}
