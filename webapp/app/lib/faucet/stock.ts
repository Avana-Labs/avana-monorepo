import "server-only"
import { getAddress, parseEther, parseUnits, type Hex } from "viem"
import { checkChain, tokenBalance, tokenDecimals, tokenMinter } from "./chain"
import type { ChainGrantOptions } from "./grant"
import { mapLimit, READS_AT_ONCE } from "./lp-mint"
import { resolveLine } from "./manifest"
import { onceRpc } from "./retry"

/**
 * How many more grants the faucet wallet can pay, for the low-balance alert (GET /api/faucet/health, watched by Better
 * Stack). ETH pays every new wallet's gas top-up plus the grant's own transactions; each token line comes from the
 * wallet's stock unless the faucet mints that token. The count is a rough one: a grant gives about half of the token
 * lines but also LPs and a stake (scripts/faucet-stock.mjs has the exact need), so the alert fires well before empty.
 */

/** Fewer grants left than this on ETH or any stocked token is "low". */
export const LOW_AT_GRANTS = 100

/** The ETH one grant's own transactions cost, on top of the wallet's gas top-up (Sepolia fees, with room). */
export const GRANT_FEES_ETH = "0.02"

export interface StockLine {
  readonly symbol: string
  /** Whole grants the stock still covers; null when the faucet mints this token (no stock needed). */
  readonly grantsLeft: number | null
}

export interface FaucetStock {
  readonly chainId: number
  /** The faucet wallet (public on-chain). */
  readonly wallet: string
  readonly eth: string
  readonly ethGrantsLeft: number
  readonly tokens: readonly StockLine[]
  /** "ETH" and the symbols below LOW_AT_GRANTS; empty when all is well. */
  readonly low: readonly string[]
}

const grantsOf = (held: bigint, each: bigint) => (each > 0n ? Number(held / each) : Number.MAX_SAFE_INTEGER)

export async function readStock(options: ChainGrantOptions, lowAt = LOW_AT_GRANTS): Promise<FaucetStock> {
  const rpc = onceRpc(options.rpc)
  const chainId = await checkChain(rpc, options.chainId)
  const manifest = await options.manifest()
  if (!manifest) throw new Error(`no deployment of chain ${chainId} in Convex`)
  const wallet = getAddress(options.minter.address)
  const ethWei = BigInt((await rpc.request({ method: "eth_getBalance", params: [wallet, "latest"] })) as Hex)
  const ethGrantsLeft = grantsOf(ethWei, parseEther(options.gasEth) + parseEther(GRANT_FEES_ETH))
  const tokens = await mapLimit(options.tokens, READS_AT_ONCE, async (line): Promise<StockLine> => {
    const token = await resolveLine(rpc, chainId, manifest.external, line)
    const address = getAddress(token.address)
    const minter = await tokenMinter(rpc, address)
    if (minter !== null && getAddress(minter) === wallet) return { symbol: token.symbol, grantsLeft: null }
    const [decimals, held] = await Promise.all([tokenDecimals(rpc, address), tokenBalance(rpc, address, wallet)])
    return { symbol: token.symbol, grantsLeft: grantsOf(held, parseUnits(token.amount, decimals)) }
  })
  const low = [
    ...(ethGrantsLeft < lowAt ? ["ETH"] : []),
    ...tokens.filter((t) => t.grantsLeft !== null && t.grantsLeft < lowAt).map((t) => t.symbol),
  ]
  const eth = (Number(ethWei / 10n ** 14n) / 10_000).toString()
  return { chainId, wallet, eth, ethGrantsLeft, tokens, low }
}
