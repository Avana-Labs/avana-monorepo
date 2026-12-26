import "server-only"
import { decodeFunctionResult, encodeFunctionData, formatUnits, getAddress, parseAbi, type Address, type Hex } from "viem"
import { REAL_ASSET_CHAIN_IDS, type Rpc } from "./chain"
import type { TokenGrant, TokenLine } from "./grants"

/**
 * The chain's tokens and USD feeds, from its release manifest's `external` list (as Convex's deployment row keeps it):
 * group "token" names each token by symbol, group "feed" names each feed "<SYMBOL> / USD (primary)".
 */
export interface ExternalEntry {
  readonly group: string
  readonly name: string
  readonly address: string
  /** False for a real third-party contract: on a chain of real assets the faucet hands out only its own, minted tokens. */
  readonly standIn?: boolean
}

const feedAbi = parseAbi([
  "function decimals() view returns (uint8)",
  "function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)",
])

async function call(rpc: Rpc, to: Address, data: Hex): Promise<Hex> {
  return (await rpc.request({ method: "eth_call", params: [{ to, data }, "latest"] })) as Hex
}

async function feedDecimals(rpc: Rpc, feed: Address): Promise<number> {
  const data = await call(rpc, feed, encodeFunctionData({ abi: feedAbi, functionName: "decimals" }))
  return decodeFunctionResult({ abi: feedAbi, functionName: "decimals", data })
}

async function feedAnswer(rpc: Rpc, feed: Address): Promise<bigint> {
  const data = await call(rpc, feed, encodeFunctionData({ abi: feedAbi, functionName: "latestRoundData" }))
  return decodeFunctionResult({ abi: feedAbi, functionName: "latestRoundData", data })[1]
}

/** A token line that cannot be resolved, and why. */
export class LineFailed extends Error {}

/**
 * A token line against the manifest: the token's address by symbol, and for a USD line the whole tokens it buys at the
 * primary feed's latest answer (rounded down to 8 decimals). A missing token or feed fails the line, naming it.
 * A real token (standIn false) is refused on a chain of real assets; elsewhere (a local copy of mainnet) it is granted
 * from the faucet wallet's stock, as it is never the token's minter (supply.ts).
 */
export async function resolveLine(rpc: Rpc, chainId: number, external: readonly ExternalEntry[], line: TokenLine): Promise<TokenGrant> {
  const token = external.find((e) => e.group === "token" && e.name.toUpperCase() === line.symbol.toUpperCase())
  if (!token) throw new LineFailed(`no ${line.symbol} token in the manifest`)
  if (token.standIn === false && REAL_ASSET_CHAIN_IDS.includes(chainId)) throw new LineFailed(`${line.symbol} in the manifest is a real token, not one the faucet mints`)
  const address = getAddress(token.address)
  if ("amount" in line) return { symbol: line.symbol, address, amount: line.amount }
  const feedName = `${line.symbol} / USD (primary)`
  const feed = external.find((e) => e.group === "feed" && e.name.toUpperCase() === feedName.toUpperCase())
  if (!feed) throw new LineFailed(`no "${feedName}" feed in the manifest`)
  const [decimals, answer] = await Promise.all([feedDecimals(rpc, getAddress(feed.address)), feedAnswer(rpc, getAddress(feed.address))])
  if (answer <= 0n) throw new LineFailed(`"${feedName}" has no price`)
  const tokens8 = (BigInt(Math.round(line.usd * 100)) * 10n ** BigInt(decimals) * 10n ** 8n) / (answer * 100n)
  return { symbol: line.symbol, address, amount: formatUnits(tokens8, 8) }
}

/** The primary USD feed of a token named in the manifest: its latest answer and decimals. */
export async function primaryFeed(rpc: Rpc, external: readonly ExternalEntry[], symbol: string): Promise<{ answer: bigint; decimals: number }> {
  const feedName = `${symbol} / USD (primary)`
  const feed = external.find((e) => e.group === "feed" && e.name.toUpperCase() === feedName.toUpperCase())
  if (!feed) throw new LineFailed(`no "${feedName}" feed in the manifest`)
  const [decimals, answer] = await Promise.all([feedDecimals(rpc, getAddress(feed.address)), feedAnswer(rpc, getAddress(feed.address))])
  if (answer <= 0n) throw new LineFailed(`"${feedName}" has no price`)
  return { answer, decimals }
}
