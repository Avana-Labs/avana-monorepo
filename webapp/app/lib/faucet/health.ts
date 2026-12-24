import "server-only"
import type { Faucet } from "./faucet"
import type { FaucetStock } from "./stock"

/**
 * The faucet's low-balance check behind GET /api/faucet/health (watched by Better Stack, alerting on any status but
 * 200). 200 while the faucet wallet's ETH and token stock cover LOW_AT_GRANTS more grants; 503 naming what runs low
 * (refill: scripts/faucet-stock.mjs for tokens, plain ETH to the wallet for gas), or when the stock cannot be read.
 * It shows the faucet wallet's address and counts, all public on-chain, and never an RPC URL. One read a minute per
 * server instance, however often it is asked.
 */

export interface FaucetHealth {
  readonly status: 200 | 404 | 503
  readonly body: Readonly<Record<string, unknown>>
}

export const HEALTH_FRESH_MS = 60_000

let last: { at: number; health: FaucetHealth } | null = null
let reading: Promise<FaucetHealth> | null = null

const healthOf = (stock: FaucetStock): FaucetHealth =>
  stock.low.length === 0
    ? { status: 200, body: { ok: true, ...stock } }
    : { status: 503, body: { ok: false, error: `faucet low on ${stock.low.join(", ")}`, ...stock } }

async function read(faucet: Faucet | null, log: (message: string) => void): Promise<FaucetHealth> {
  if (!faucet) return { status: 404, body: { ok: false, error: "no faucet in this deployment" } }
  try {
    const stock = await faucet.stock("ethereum")
    return stock ? healthOf(stock) : { status: 404, body: { ok: false, error: "no faucet on this chain" } }
  } catch (error) {
    // An RPC error names its URL, which holds the endpoint's key.
    log(`faucet health: ${String(error instanceof Error ? error.message : error).replace(/\bhttps?:\/\/\S+/g, "<rpc>")}`)
    return { status: 503, body: { ok: false, error: "the faucet's balance could not be read" } }
  }
}

export async function faucetHealth(
  faucet: () => Faucet | null,
  now: () => number = Date.now,
  log: (message: string) => void = (message) => console.error(message),
): Promise<FaucetHealth> {
  if (!last || now() - last.at >= HEALTH_FRESH_MS) {
    reading ??= read(faucet(), log).finally(() => {
      reading = null
    })
    last = { at: now(), health: await reading }
  }
  return last.health
}

/** Tests only: forgets the last read. */
export function forgetFaucetHealth() {
  last = null
  reading = null
}
