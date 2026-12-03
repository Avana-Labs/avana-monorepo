import { aaveAdapterAbi, aaveV4SpokeAbi, lpVaultAbi } from "@avana/protocol/abis"
import { erc20Abi, type Address, type PublicClient } from "viem"
import { NATIVE_TOKEN, type ActionMarket, type DecodedAction, type TokenSource } from "./decode-action"

/**
 * Turns a decoded action's addresses into what the receipt shows: each token's symbol and decimals, and the market's
 * name (a Lend asset, an LP pair, a stake token, CoW Protocol). Every read is a view call on the transaction's chain;
 * a read that fails drops that amount rather than showing a wrong one.
 */

export type ReceiptToken = { address: Address; symbol: string; decimals: number }
export type ResolvedAmount = { token: ReceiptToken; amount: bigint }
export type ResolvedMarket = {
  label: string
  /** The pool's two token symbols when the market is an LP pair (the receipt shows both icons). */
  pair: readonly [string, string] | null
  /** The Lend Spoke the action used. */
  spoke: Address | null
}
export type ResolvedAction = Omit<DecodedAction, "amounts" | "fees" | "market"> & {
  amounts: ResolvedAmount[]
  fees: ResolvedAmount[]
  market: ResolvedMarket | null
}

export type ReceiptReader = Pick<PublicClient, "readContract">

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

export function shortAddress(address: string) {
  return `${address.slice(0, 6)}…${address.slice(-4)}`
}

export async function resolveAction(
  action: DecodedAction,
  reader: ReceiptReader,
  nativeSymbol = "ETH",
): Promise<ResolvedAction> {
  const tokens = new Map<string, Promise<ReceiptToken | null>>()

  const readToken = async (address: Address): Promise<ReceiptToken | null> => {
    if (same(address, NATIVE_TOKEN)) return { address, symbol: nativeSymbol, decimals: 18 }
    try {
      const [symbol, decimals] = await Promise.all([
        reader.readContract({ address, abi: erc20Abi, functionName: "symbol" }),
        reader.readContract({ address, abi: erc20Abi, functionName: "decimals" }),
      ])
      return { address, symbol: String(symbol), decimals: Number(decimals) }
    } catch {
      return null
    }
  }
  const token = (address: Address) => {
    const key = address.toLowerCase()
    let entry = tokens.get(key)
    if (!entry) {
      entry = readToken(address)
      tokens.set(key, entry)
    }
    return entry
  }
  const sourceToken = async (source: TokenSource): Promise<ReceiptToken | null> => {
    if ("token" in source) return token(source.token)
    try {
      const reserve = await reader.readContract({
        address: source.spoke,
        abi: aaveV4SpokeAbi,
        functionName: "getReserve",
        args: [source.reserveId],
      })
      return token((reserve as { underlying: Address }).underlying)
    } catch {
      return null
    }
  }
  const resolveAmounts = async (list: DecodedAction["amounts"]) =>
    (
      await Promise.all(
        list.map(async ({ source, amount }) => {
          const resolved = await sourceToken(source)
          return resolved ? { token: resolved, amount } : null
        }),
      )
    ).filter((entry): entry is ResolvedAmount => entry !== null)

  const [amounts, fees] = await Promise.all([resolveAmounts(action.amounts), resolveAmounts(action.fees)])
  const market = await resolveMarket(action, amounts, reader, token, sourceToken)
  return { ...action, amounts, fees, market }
}

async function resolveMarket(
  action: DecodedAction,
  amounts: readonly ResolvedAmount[],
  reader: ReceiptReader,
  token: (address: Address) => Promise<ReceiptToken | null>,
  sourceToken: (source: TokenSource) => Promise<ReceiptToken | null>,
): Promise<ResolvedMarket | null> {
  const market: ActionMarket | null = action.market
  if (!market) {
    // An LP action with no market event (adding liquidity, a removal, LP fees): its two tokens name the pool.
    const [first, second] = amounts
    if (amounts.length !== 2 || !first || !second) return null
    const pair = [first.token.symbol, second.token.symbol] as const
    return { label: `${pair[0]} / ${pair[1]}`, pair, spoke: null }
  }
  switch (market.kind) {
    case "venue":
      return { label: market.name, pair: null, spoke: null }
    case "spoke": {
      // A Lend market is its asset's: the token the Spoke reserve holds.
      const asset = amounts[0]?.token ?? (await sourceToken({ spoke: market.spoke, reserveId: market.reserveId }))
      return { label: asset?.symbol ?? shortAddress(market.spoke), pair: null, spoke: market.spoke }
    }
    case "stake-token": {
      const stakeToken = await token(market.stakeToken)
      return { label: stakeToken?.symbol ?? shortAddress(market.stakeToken), pair: null, spoke: null }
    }
    case "lp-market": {
      try {
        const lpVault = (await reader.readContract({
          address: market.adapter,
          abi: aaveAdapterAbi,
          functionName: "LP_VAULT",
        })) as Address
        const listed = (await reader.readContract({
          address: lpVault,
          abi: lpVaultAbi,
          functionName: "getMarket",
          args: [market.marketId],
        })) as { token0: Address; token1: Address }
        const [token0, token1] = await Promise.all([token(listed.token0), token(listed.token1)])
        if (token0 && token1) {
          const pair = [token0.symbol, token1.symbol] as const
          return { label: `${pair[0]} / ${pair[1]}`, pair, spoke: null }
        }
      } catch {
        // The pair stays unnamed; the market's number still tells markets apart.
      }
      return { label: `#${market.marketId}`, pair: null, spoke: null }
    }
  }
}
