import { aaveAdapterAbi, aaveV4SpokeAbi, lpVaultAbi, vaultTokenAbi } from "@avana/protocol/abis"
import { erc20Abi, type Address, type PublicClient } from "viem"
import { NATIVE_TOKEN, type ActionLeg, type ActionMarket, type DecodedAction, type TokenSource } from "./decode-action"
import { shortAddress } from "@/app/lib/short-address"

/**
 * Turns a decoded action's addresses into what the receipt shows: each token's symbol and decimals, and the market's
 * name (a Lend asset, an LP pair, a stake token, CoW Protocol). Every read is a view call on the transaction's chain;
 * a read that fails drops that amount rather than showing a wrong one.
 */

export type ReceiptToken = { address: Address; symbol: string; decimals: number }
/** `lp`: a market's vault-token credit, which the receipt reads as the pool's LP ("240.07 USDC / USDT LP"). */
export type ResolvedAmount = { token: ReceiptToken; amount: bigint; unit?: "lp" }
export type ResolvedMarket = {
  label: string
  /** The pool's two token symbols when the market is an LP pair (the receipt shows both icons). */
  pair: readonly [string, string] | null
  /** The Lend Spoke the action used. */
  spoke: Address | null
}
export type ResolvedLeg = Omit<ActionLeg, "amounts" | "market"> & {
  amounts: ResolvedAmount[]
  market: ResolvedMarket | null
}
export type ResolvedAction = Omit<DecodedAction, "amounts" | "fees" | "market" | "legs"> & {
  amounts: ResolvedAmount[]
  fees: ResolvedAmount[]
  market: ResolvedMarket | null
  legs?: ResolvedLeg[]
}

export type ReceiptReader = Pick<PublicClient, "readContract">

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

export { shortAddress }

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
        list.map(async ({ source, amount, unit }) => {
          const resolved = await sourceToken(source)
          return resolved ? { token: resolved, amount, ...(unit ? { unit } : {}) } : null
        }),
      )
    ).filter((entry): entry is ResolvedAmount => entry !== null)

  // A pledge and the loop after it name the same market: its pair is read once.
  const markets = new Map<string, Promise<ResolvedMarket | null>>()
  const marketOf = (market: ActionMarket | null, amounts: readonly ResolvedAmount[]) => {
    if (!market) return resolveMarket(market, amounts, reader, token, sourceToken)
    const key = JSON.stringify(market, (_key, value) => (typeof value === "bigint" ? value.toString() : value)).toLowerCase()
    let entry = markets.get(key)
    if (!entry) {
      entry = resolveMarket(market, amounts, reader, token, sourceToken)
      markets.set(key, entry)
    }
    return entry
  }
  const resolveLeg = async (leg: ActionLeg): Promise<ResolvedLeg> => {
    const amounts = await resolveAmounts(leg.amounts)
    return { ...leg, amounts, market: await marketOf(leg.market, amounts) }
  }

  const { legs, ...main } = action
  const [amounts, fees] = await Promise.all([resolveAmounts(action.amounts), resolveAmounts(action.fees)])
  const [market, resolvedLegs] = await Promise.all([
    marketOf(action.market, amounts),
    legs ? Promise.all(legs.map(resolveLeg)) : Promise.resolve(null),
  ])
  return { ...main, amounts, fees, market, ...(resolvedLegs ? { legs: resolvedLegs } : {}) }
}

async function resolveMarket(
  market: ActionMarket | null,
  amounts: readonly ResolvedAmount[],
  reader: ReceiptReader,
  token: (address: Address) => Promise<ReceiptToken | null>,
  sourceToken: (source: TokenSource) => Promise<ReceiptToken | null>,
): Promise<ResolvedMarket | null> {
  if (!market) {
    // An LP action with no market event (adding liquidity, a removal, LP fees): its two tokens name the pool.
    const tokens = amounts.filter((entry) => entry.unit !== "lp")
    const [first, second] = tokens
    if (tokens.length !== 2 || !first || !second) return null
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
    case "lp-market":
      return lpMarketOf(market.adapter, market.marketId, reader, token)
    case "vault-token": {
      // A removal's events name no market id: the market's vault token holds it.
      let marketId: bigint
      try {
        marketId = (await reader.readContract({
          address: market.vaultToken,
          abi: vaultTokenAbi,
          functionName: "marketId",
        })) as bigint
      } catch {
        // The LP's own two tokens, when the removal returned them, still name the pool.
        return resolveMarket(null, amounts, reader, token, sourceToken)
      }
      return lpMarketOf(market.adapter, marketId, reader, token)
    }
  }
}

/** An Avana market by its pair, read from the adapter's LPVault; its number when the pair cannot be read. */
async function lpMarketOf(
  adapter: Address,
  marketId: bigint,
  reader: ReceiptReader,
  token: (address: Address) => Promise<ReceiptToken | null>,
): Promise<ResolvedMarket> {
  try {
    const lpVault = (await reader.readContract({
      address: adapter,
      abi: aaveAdapterAbi,
      functionName: "LP_VAULT",
    })) as Address
    const listed = (await reader.readContract({
      address: lpVault,
      abi: lpVaultAbi,
      functionName: "getMarket",
      args: [marketId],
    })) as { token0: Address; token1: Address }
    const [token0, token1] = await Promise.all([token(listed.token0), token(listed.token1)])
    if (token0 && token1) {
      const pair = [token0.symbol, token1.symbol] as const
      return { label: `${pair[0]} / ${pair[1]}`, pair, spoke: null }
    }
  } catch {
    // The pair stays unnamed; the market's number still tells markets apart.
  }
  return { label: `#${marketId}`, pair: null, spoke: null }
}
