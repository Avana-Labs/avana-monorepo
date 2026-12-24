import { cookies } from "next/headers"
import type { ChainKey } from "@/app/lib/chains"
import { faucetFromEnv } from "@/app/lib/faucet/server"
import { readActiveSiweSession } from "@/app/lib/siwe/session-store"
import { rejectBots } from "../../_lib/bot-check"
import { assertSameOrigin, assertSameOriginRead, clientKey, clientNetwork, rateLimitShared } from "../../_lib/request-guards"

/**
 * Test funds for the signed-in wallet, granted here on the server (app/lib/faucet): the faucet wallet mints the test
 * tokens, tops up gas and mints the LP positions, for the wallet of the session cookie, never for an address the
 * browser names. Grant records and the one-grant-at-a-time lock are in Convex (faucetGrants). A deployment without
 * the faucet's server-only settings (app/lib/faucet/server.ts) answers 404.
 *
 *   POST {}                                  every chain the faucet serves, once each, safe to repeat (the one-click
 *                                            onboarding button): { wallet, grants, failed }, 201 when this call granted
 *                                            a chain, 200 when all were granted already, 500 when one failed (the others
 *                                            are kept; the next call retries only the failed one)
 *   POST { "chain": "ethereum" | "base" }   one chain: grants once per wallet and chain; a repeat returns the record,
 *                                            after re-running the token and LP lines that failed (a busy RPC); 429 with
 *                                            failedStep "network" once this network funded its new wallets of the day
 *   POST { "chain", "gas": true }            "Get gas": a granted wallet below 0.01 ETH is topped back up to the chain's
 *                                            gas amount, once a day: { refilled, txHash? }; 409 before a grant, 429
 *                                            with retryAt while the day's refill is used
 *   POST { "chain", "lp": "3-105" }         "Get LP": a granted wallet gets one LP of that market (integrationId-marketId)
 *   GET                                      the recorded grants
 *   GET  ?chain=ethereum|base               one chain's recorded grant, or 404
 *   GET  ?chains                            the chains this deployment's faucet serves
 */

/** A full grant (gas, tokens, three LP mints) takes about 70 s: keep the function alive for it. */
export const maxDuration = 300

const NO_STORE = { "cache-control": "no-store" }
const MAX_BODY = 4 * 1024

async function sessionWallet(): Promise<string | null> {
  const session = (await cookies()).get("avana_siwe")?.value
  return (await readActiveSiweSession(session))?.wallet ?? null
}

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: NO_STORE })

export async function POST(req: Request) {
  if (!assertSameOrigin(req)) return Response.json({ error: "origin not allowed" }, { status: 403 })
  const bot = await rejectBots("/api/faucet/grant")
  if (bot) return bot
  const faucet = faucetFromEnv()
  if (!faucet) return json({ error: "no faucet in this deployment" }, 404)
  if (!(await rateLimitShared(`faucet-grant:${clientKey(req)}`, 10, 60_000))) return json({ error: "too many grant requests" }, 429)
  const wallet = await sessionWallet()
  if (!wallet) return json({ error: "sign in first" }, 401)
  if (!(await rateLimitShared(`faucet-grant-wallet:${wallet.toLowerCase()}`, 5, 60_000))) {
    return json({ error: "too many grant requests" }, 429)
  }
  const text = await req.text().catch(() => "")
  if (text.length > MAX_BODY) return json({ error: "body too large" }, 413)
  let body: { chain?: unknown; gas?: unknown; lp?: unknown } = {}
  try {
    body = ((text ? JSON.parse(text) : {}) ?? {}) as typeof body
  } catch {
    body = {}
  }
  const { chain } = body
  const network = clientNetwork(req)
  // No chain: every chain the faucet serves. A named chain must be one this deployment's faucet serves.
  if (chain === undefined) {
    const all = await faucet.grantAll(wallet, network)
    return json(all, all.status)
  }
  if (typeof chain !== "string" || !(faucet.chains() as string[]).includes(chain)) return json({ error: "unknown chain" }, 400)
  if (body.gas === true) {
    const gas = await faucet.refillGas(chain, wallet)
    if (!gas.ok) return json({ error: gas.error, ...(gas.retryAt ? { retryAt: gas.retryAt } : {}) }, gas.status)
    return json(gas, gas.refilled ? 201 : 200)
  }
  if (typeof body.lp === "string") {
    // "Get LP" for one market: a few an hour per wallet (each mints two test tokens and an LP).
    if (!(await rateLimitShared(`faucet-lp-wallet:${wallet.toLowerCase()}`, 12, 60 * 60_000))) {
      return json({ error: "too many LP requests: try again later" }, 429)
    }
    const lp = await faucet.grantLp(chain, wallet, body.lp)
    if (!lp.ok) return json({ error: lp.error }, lp.status)
    return json(lp, 201)
  }
  const answer = (result: Awaited<ReturnType<typeof faucet.grant>>) =>
    result.ok
      ? { status: result.existing ? 200 : 201, body: result.record }
      : { status: result.status, body: { error: result.error, ...(result.failedStep ? { failedStep: result.failedStep } : {}) } }
  // The onboarding card asks for the grant's lines as they happen (B1b): one JSON line per sent or confirmed
  // transaction, then the answer the plain request gets, as `{ type: "result", status, body }`.
  if ((req.headers.get("accept") ?? "").includes("application/x-ndjson")) {
    const encoder = new TextEncoder()
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const write = (line: unknown) => controller.enqueue(encoder.encode(`${JSON.stringify(line)}\n`))
        const result = await faucet.grant(chain, wallet, (event) => write({ type: "progress", ...event }), network)
        write({ type: "result", ...answer(result) })
        controller.close()
      },
    })
    return new Response(stream, { status: 200, headers: { ...NO_STORE, "content-type": "application/x-ndjson" } })
  }
  const { status, body: answered } = answer(await faucet.grant(chain, wallet, undefined, network))
  return json(answered, status)
}

export async function GET(req: Request) {
  if (!assertSameOriginRead(req)) return Response.json({ error: "origin not allowed" }, { status: 403 })
  const faucet = faucetFromEnv()
  const params = new URL(req.url).searchParams
  if (params.has("chains")) return json({ chains: faucet ? faucet.chains() : [] })
  if (!faucet) return json({ error: "no faucet in this deployment" }, 404)
  if (!(await rateLimitShared(`faucet-read:${clientKey(req)}`, 60, 60_000))) return json({ error: "too many requests" }, 429)
  const wallet = await sessionWallet()
  if (!wallet) return json({ error: "sign in first" }, 401)
  const chain = params.get("chain")
  if (chain !== null && !(faucet.chains() as string[]).includes(chain)) return json({ error: "unknown chain" }, 400)
  try {
    if (chain === null) return json({ wallet, grants: await faucet.lookupAll(wallet) })
    const record = await faucet.lookup(chain as ChainKey, wallet)
    return record ? json(record) : json({ error: "no grant" }, 404)
  } catch {
    return json({ error: "the grant store is unavailable" }, 503)
  }
}
