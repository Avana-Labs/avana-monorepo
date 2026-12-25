import { cookies } from "next/headers"
import { after } from "next/server"
import type { ChainKey } from "@/app/lib/chains"
import { faucetFromEnv } from "@/app/lib/faucet/server"
import { readActiveSiweSession } from "@/app/lib/siwe/session-store"
import { rejectBots } from "../../_lib/bot-check"
import { assertSameOrigin, assertSameOriginRead, clientNetwork, rateLimitShared } from "../../_lib/request-guards"

/** Test funds for the signed-in wallet, granted here on the server (app/lib/faucet): the faucet's wallets send the ETH, the test tokens and the LP positions, for the wallet of the session cookie, never for an address the browser names. */

/** A request follows its wallet through the queue, and works the queue for others: the function stays up for both. */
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
  const wallet = await sessionWallet()
  if (!wallet) return json({ error: "sign in first" }, 401)
  if (!(await rateLimitShared(`faucet-grant-wallet:${wallet.toLowerCase()}`, 5, 60_000))) {
    return json({ error: "too many grant requests" }, 429)
  }
  const text = await req.text().catch(() => "")
  if (text.length > MAX_BODY) return json({ error: "body too large" }, 413)
  let body: { chain?: unknown; lp?: unknown } = {}
  try {
    body = ((text ? JSON.parse(text) : {}) ?? {}) as typeof body
  } catch {
    body = {}
  }
  after(() => faucet.idle())
  const { chain } = body
  const network = clientNetwork(req)
  // No chain: every chain the faucet serves. A named chain must be one this deployment's faucet serves.
  if (chain === undefined) {
    const all = await faucet.grantAll(wallet, network)
    return json(all, all.status)
  }
  if (typeof chain !== "string" || !(faucet.chains() as string[]).includes(chain)) return json({ error: "unknown chain" }, 400)
  if (typeof body.lp === "string") {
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
  const wallet = await sessionWallet()
  if (!wallet) return json({ error: "sign in first" }, 401)
  // Counted per wallet, never per network: a whole office behind one address is funded side by side.
  if (!(await rateLimitShared(`faucet-read-wallet:${wallet.toLowerCase()}`, 60, 60_000))) return json({ error: "too many requests" }, 429)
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
