import { cookies } from "next/headers"
import { readActiveSiweSession } from "@/app/lib/siwe/session-store"
import { assertSameOrigin, assertSameOriginRead } from "../../_lib/request-guards"

/**
 * Test funds for the signed-in wallet, from the operator faucet. The faucet listens on 127.0.0.1 only,
 * so the app asks it from the server, for the wallet of the session cookie, never for an address the browser names.
 * FAUCET_URL (server-only) is set where a faucet runs; elsewhere the route answers 404.
 *
 *   POST {}                                  every network the faucet serves, once each, safe to repeat (the one-click
 *                                            "Enter the testnet"). The faucet answers { wallet, grants, failed }: 201 when
 *                                            this call granted a network, 200 when all were granted already, 500 when one
 *                                            failed (the others are kept; the next call retries only the failed one)
 *   POST { "chain": "ethereum" | "base" }   one network: grants once per wallet and chain; a repeat returns the record
 *   GET                                      the recorded grants
 *   GET  ?chain=ethereum|base               one network's recorded grant, or 404
 *   GET  ?chains                            the networks this deployment's faucet serves
 */

/** A full grant (gas, tokens, three LP mints) takes about 70 s on Sepolia: keep the function alive for it. */
export const maxDuration = 300

const CHAINS = new Set(["ethereum", "base"])
const NO_STORE = { "cache-control": "no-store" }

function faucetUrl(): string | null {
  return process.env.FAUCET_URL?.trim().replace(/\/+$/, "") || null
}

function faucetChains() {
  const configured = process.env.FAUCET_CHAINS
  if (configured === undefined) return [...CHAINS]
  return [...new Set(configured.split(",").map((chain) => chain.trim()).filter((chain) => CHAINS.has(chain)))]
}

async function sessionWallet(): Promise<string | null> {
  const session = (await cookies()).get("avana_siwe")?.value
  return (await readActiveSiweSession(session))?.wallet ?? null
}

async function relay(response: Response): Promise<Response> {
  const body = await response.text()
  return new Response(body, { status: response.status, headers: { "content-type": "application/json", ...NO_STORE } })
}

export async function POST(req: Request) {
  if (!assertSameOrigin(req)) return Response.json({ error: "origin not allowed" }, { status: 403 })
  const base = faucetUrl()
  if (!base) return Response.json({ error: "no faucet on this network" }, { status: 404, headers: NO_STORE })
  const wallet = await sessionWallet()
  if (!wallet) return Response.json({ error: "sign in first" }, { status: 401, headers: NO_STORE })
  const { chain } = ((await req.json().catch(() => ({}))) ?? {}) as { chain?: unknown }
  // No chain: every network the faucet serves. A named chain must be one this deployment's faucet serves.
  if (chain !== undefined && (typeof chain !== "string" || !faucetChains().includes(chain))) {
    return Response.json({ error: "unknown chain" }, { status: 400, headers: NO_STORE })
  }
  try {
    return await relay(
      await fetch(`${base}/v1/grant`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(chain === undefined ? { wallet } : { chain, wallet }),
      }),
    )
  } catch {
    return Response.json({ error: "the faucet is not running" }, { status: 502, headers: NO_STORE })
  }
}

export async function GET(req: Request) {
  if (!assertSameOriginRead(req)) return Response.json({ error: "origin not allowed" }, { status: 403 })
  const base = faucetUrl()
  const params = new URL(req.url).searchParams
  if (params.has("chains")) return Response.json({ chains: base ? faucetChains() : [] }, { headers: NO_STORE })
  if (!base) return Response.json({ error: "no faucet on this network" }, { status: 404, headers: NO_STORE })
  const wallet = await sessionWallet()
  if (!wallet) return Response.json({ error: "sign in first" }, { status: 401, headers: NO_STORE })
  const chain = params.get("chain")
  if (chain !== null && !faucetChains().includes(chain)) {
    return Response.json({ error: "unknown chain" }, { status: 400, headers: NO_STORE })
  }
  try {
    const query: Record<string, string> = chain === null ? { wallet } : { chain, wallet }
    return await relay(await fetch(`${base}/v1/grant?${new URLSearchParams(query)}`))
  } catch {
    return Response.json({ error: "the faucet is not running" }, { status: 502, headers: NO_STORE })
  }
}
