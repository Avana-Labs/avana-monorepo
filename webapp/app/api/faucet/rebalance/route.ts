import { createHash, timingSafeEqual } from "node:crypto"
import { after, connection } from "next/server"
import { REBALANCE_DEFAULTS, rebalancePools } from "@/app/lib/faucet/rebalance"
import { faucetFromEnv } from "@/app/lib/faucet/server"

/**
 * Brings the faucet chain's pools back to the price feeds with swaps from the faucet wallet (app/lib/faucet/rebalance).
 * Owner only: `Authorization: Bearer <FAUCET_REBALANCE_SECRET>` (its own secret; `CONVEX_FAUCET_SECRET` until that one is set). A dry run unless the body says `"dryRun": false`.
 * Body (all optional): dryRun, toleranceBps (10–500), maxUsdPerPool (1–100000), maxUsdTotal (1–500000), only (market names or pool ids).
 */

export const maxDuration = 300

/** The grants that waited for a run stop this long before the request ends: a worker follows its last send 40 s more. */
const LANE_MARGIN_MS = 60_000

const NO_STORE = { "cache-control": "no-store" }
const MAX_BODY = 8 * 1024

const digest = (value: string) => createHash("sha256").update(value).digest()
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: NO_STORE })

function bounded(value: unknown, low: number, high: number, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(high, Math.max(low, value)) : fallback
}

export async function POST(request: Request) {
  await connection()
  const startedAt = Date.now()
  const secret = process.env.FAUCET_REBALANCE_SECRET || process.env.CONVEX_FAUCET_SECRET || ""
  if (secret.length < 32) return json({ error: "not configured" }, 503)
  if (!timingSafeEqual(digest(request.headers.get("authorization") ?? ""), digest(`Bearer ${secret}`))) {
    return json({ error: "unauthorized" }, 401)
  }
  const faucet = faucetFromEnv()
  const options = faucet?.chainOptions("ethereum") ?? null
  if (!options) return json({ error: "no faucet in this deployment" }, 404)

  const text = await request.text().catch(() => "")
  if (text.length > MAX_BODY) return json({ error: "body too large" }, 413)
  let body: Record<string, unknown>
  try {
    body = ((text ? JSON.parse(text) : {}) ?? {}) as Record<string, unknown>
  } catch {
    return json({ error: "the body is not JSON" }, 400)
  }
  const only = Array.isArray(body.only) ? body.only.filter((x): x is string => typeof x === "string").slice(0, 100) : undefined

  const dryRun = body.dryRun !== false
  const lane = dryRun ? null : faucet?.rebalanceLane("ethereum", { until: startedAt + maxDuration * 1000 - LANE_MARGIN_MS })
  // The grants that waited for the run are sent after it, on this server.
  if (lane && faucet) after(() => faucet.idle())
  try {
    const report = await rebalancePools(options, {
      ...REBALANCE_DEFAULTS,
      dryRun,
      ...(lane ? { lane } : {}),
      toleranceBps: bounded(body.toleranceBps, 10, 500, REBALANCE_DEFAULTS.toleranceBps),
      maxUsdPerPool: bounded(body.maxUsdPerPool, 1, 100_000, REBALANCE_DEFAULTS.maxUsdPerPool),
      maxUsdTotal: bounded(body.maxUsdTotal, 1, 500_000, REBALANCE_DEFAULTS.maxUsdTotal),
      ...(only && only.length > 0 ? { only } : {}),
    })
    return json(report)
  } catch (error) {
    // An RPC error names its URL, which holds the endpoint's key.
    const message = String(error instanceof Error ? error.message : error).replace(/\bhttps?:\/\/\S+/g, "<rpc>")
    console.error(`pool rebalance: ${message}`)
    return json({ error: message.slice(0, 300) }, 500)
  }
}
