import "server-only"
import { getAddress, parseEther, type Hex } from "viem"
import { tokenBalance, tokenMinter } from "./chain"
import { grantLines, type ChainGrantOptions } from "./grant"

/**
 * How many more people the faucet wallet can fund, for the low-balance alert (GET /api/faucet/health, watched by Better
 * Stack). ETH pays every wallet's top-up and the grants' own transactions; a token is counted by the most one wallet
 * takes of it, its LPs and stake included, though a wallet gets about half of the tokens: the alert fires early.
 */

/** Fewer people left than this on ETH or any stocked token is "low". */
export const LOW_AT_GRANTS = 100

/** The ETH one person's share of the faucet's transactions costs: about 6M gas at the faucet's tip. */
export const GRANT_FEES_ETH = "0.0004"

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
  const { rpc, chainId } = options
  const lines = await grantLines(options)
  const wallet = options.wallets.address(0)
  const ethWei = BigInt((await rpc.request({ method: "eth_getBalance", params: [wallet, "latest"] })) as Hex)
  const ethGrantsLeft = grantsOf(ethWei, parseEther(options.gasEth) + parseEther(GRANT_FEES_ETH))
  const tokens = await Promise.all(
    lines.tokens.map(async ({ symbol, address }): Promise<StockLine> => {
      const minter = await tokenMinter(options.shared, address)
      if (minter !== null && getAddress(minter) === wallet) return { symbol, grantsLeft: null }
      const [each, held] = await Promise.all([lines.perPerson(symbol), tokenBalance(rpc, address, wallet)])
      return { symbol, grantsLeft: grantsOf(held, each) }
    }),
  )
  const low = [
    ...(ethGrantsLeft < lowAt ? ["ETH"] : []),
    ...tokens.filter((t) => t.grantsLeft !== null && t.grantsLeft < lowAt).map((t) => t.symbol),
  ]
  const eth = (Number(ethWei / 10n ** 14n) / 10_000).toString()
  return { chainId, wallet, eth, ethGrantsLeft, tokens, low }
}
