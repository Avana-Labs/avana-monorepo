import { decodeFunctionData, encodeFunctionResult, getAddress, pad, parseAbi, toFunctionSelector, type Address, type Hex } from "viem"
import type { UmbrellaDeployment } from "@/app/lib/umbrella/deployment"
import type { Rpc } from "../chain"
import type { ChainGrantOptions, Minter } from "../grant"
import type { TokenLine } from "../grants"
import type { LpManifest } from "../lp-mint"

/**
 * A mocked chain listing Ethereum Sepolia's Borrow sections (21 Dec 2026): seven stable, four governance, four
 * blue-chip, three ETH and two BTC pairs on Uniswap v2, v3 and v4, and the seven Loop pools. The faucet wallet's sends
 * are estimated on the mined state, as a node does: a v2 pair refuses to mint before its tokens are in a block.
 */

export const CHAIN_ID = 999
export const SIGNER = getAddress("0x5157000000000000000000000000000000000001")
const DEPLOYER = getAddress("0x0000000000000000000000000000000000000bad")
export const WALLET = getAddress("0x00000000000000000000000000000000000a11ce")

const at = (n: number): Address => getAddress(`0x${n.toString(16).padStart(40, "0")}`)
export const SYMBOLS = ["WETH", "USDC", "USDT", "GHO", "WBTC", "LINK", "AAVE", "DAI", "USDe", "USDS", "UNI", "cbETH", "wstETH", "rETH", "cbBTC", "tBTC"] as const
export const TOKEN = Object.fromEntries(SYMBOLS.map((symbol, i) => [symbol, at(0xa000 + i)])) as Record<(typeof SYMBOLS)[number], Address>
const FEED = Object.fromEntries(SYMBOLS.map((symbol, i) => [symbol, at(0xb000 + i)])) as Record<(typeof SYMBOLS)[number], Address>
export const NPM = at(0xf1)
export const POSM = at(0xf2)
export const PERMIT2 = at(0xf3)
const STATE_VIEW = at(0xf4)
export const WRAPPER = at(0xf5)
const LOOP_HOOK = at(0xf6)
const RISK = at(0xe8)
const VAULT = { 1: at(0xe1), 3: at(0xe3), 4: at(0xe4) } as const
export const TOKENIZATION = at(0xd1)
export const STAKE_TOKEN = at(0xd2)

const STABLE = ["USDC-USDT", "USDC-DAI", "DAI-USDT", "USDC-GHO", "GHO-USDT", "USDC-USDS", "USDC-USDe"]
const SECTIONS = { stable: STABLE, gov: ["LINK-WETH", "LINK-USDC", "AAVE-WETH", "UNI-WETH"], blue: ["WETH-USDC", "WETH-USDT", "WBTC-USDC", "WBTC-WETH"], eth: ["wstETH-WETH", "cbETH-WETH", "rETH-WETH"], btc: ["cbBTC-WBTC", "tBTC-WBTC"] }
const LOOPS = { loopStable: ["USDC-USDT", "USDC-DAI", "USDC-USDS", "USDC-USDe"], loopGho: ["USDC-GHO"], loopBlue: ["WETH-USDC", "WETH-USDT"] }

type Market = LpManifest["markets"][number]
export const WIDE = { lower: -10_635, upper: 10_649 }
export const FULL = { lower: -887_272, upper: 887_272 }

function marketsOf(): Market[] {
  const markets: Market[] = []
  let pool = 0x1000
  let spoke = 0xc000
  const list = (integrationId: number, names: string[], prefix: string, suffix: string) => {
    const section = at(++spoke)
    for (const name of names) {
      const id = pad(at(++pool))
      const base = { integrationId, name: `${prefix}${name}${suffix}`, pool: id, tokens: name.split("-").map((symbol) => TOKEN[symbol as keyof typeof TOKEN]), spoke: section, open: true }
      const marketId = markets.length + 1
      markets.push({ ...base, marketId: String(marketId), kind: "full-range", bandLower: FULL.lower, bandUpper: FULL.upper })
      if (integrationId !== 4) markets.push({ ...base, marketId: String(marketId + 1), kind: "custom-range", bandLower: WIDE.lower, bandUpper: WIDE.upper })
    }
  }
  for (const names of Object.values(SECTIONS)) list(1, names, "uni-", "-100")
  for (const names of Object.values(SECTIONS)) list(3, names, "univ4-", "-100")
  for (const names of Object.values(LOOPS)) list(3, names, "univ4-loop-", "")
  for (const names of Object.values(SECTIONS)) list(4, names, "uni-v2-", "")
  return markets
}

export const manifest: LpManifest = {
  chainId: CHAIN_ID,
  integrations: [
    { integrationId: 1, kind: "uniswap-v3", lpVault: VAULT[1], riskModule: RISK },
    { integrationId: 3, kind: "uniswap-v4", lpVault: VAULT[3], riskModule: RISK },
    { integrationId: 4, kind: "uniswap-v2", lpVault: VAULT[4], riskModule: RISK },
  ],
  markets: marketsOf(),
  external: [
    ...SYMBOLS.map((name) => ({ group: "token", name, address: TOKEN[name], standIn: true })),
    ...SYMBOLS.map((name) => ({ group: "feed", name: `${name} / USD (primary)`, address: FEED[name], standIn: true })),
    { group: "uniswap-v3", name: "NonfungiblePositionManager", address: NPM, standIn: true },
    { group: "uniswap-v4", name: "PositionManager", address: POSM, standIn: true },
    { group: "uniswap-v4", name: "Permit2", address: PERMIT2, standIn: true },
    { group: "uniswap-v4", name: "StateView", address: STATE_VIEW, standIn: true },
  ],
}

export const umbrella: UmbrellaDeployment[] = (["GHO", "USDC"] as const).map((symbol) => ({
  chainId: CHAIN_ID, version: "1", umbrella: at(0xd3), rewardsController: at(0xd4), stakeToken: STAKE_TOKEN, tokenizationSpoke: TOKENIZATION,
  hub: at(0xd5), asset: TOKEN[symbol], assetId: 1, spoke: at(0xd6), riskModule: at(0xd7), debtReserveId: 1, offsetWallet: at(0xd8),
}))

export const ABI = parseAbi([
  "function MINTER() view returns (address)",
  "function decimals() view returns (uint8)",
  "function balanceOf(address) view returns (uint256)",
  "function transfer(address to, uint256 amount) returns (bool)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)",
  "function fee() view returns (uint24)",
  "function tickSpacing() view returns (int24)",
  "function slot0() view returns (uint160, int24, uint16, uint16, uint16, uint8, bool)",
  "function poolKey(bytes32 poolId) view returns ((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks))",
  "function marketsOf(bytes32 pool) view returns ((uint256 fullRange, uint256 customRange))",
  "function getMarket(uint256 marketId) view returns ((bytes32 pool, address spoke, address vaultToken, address lpOracle, uint256 reserveId, uint256 priceReserveId0, uint256 priceReserveId1, int24 bandLower, int24 bandUpper, uint16 ltvBps, uint8 unitDecimals, uint8 kind, bool active))",
  "function EXECUTOR() view returns (address)",
  "function getSlot0(bytes32 poolId) view returns (uint160, int24, uint24, uint24)",
  "function POSITIONS() view returns (address)",
  "function token0() view returns (address)",
  "function getReserves() view returns (uint112, uint112, uint32)",
  "function totalSupply() view returns (uint256)",
  "function previewDeposit(uint256) view returns (uint256)",
  "function maxDeposit(address) view returns (uint256)",
  "function deposit(uint256 assets, address receiver) returns (uint256)",
  "function wrap(address pair, uint256 amount, address to) returns (uint256 tokenId)",
])
const ALLOWANCE = parseAbi(["function allowance(address owner, address spender) view returns (uint256)"])
const PERMIT_ALLOWANCE = parseAbi(["function allowance(address owner, address token, address spender) view returns (uint160, uint48, uint48)"])
export const PAIR_MINT = parseAbi(["function mint(address to) returns (uint256 liquidity)"])
export const UNI_NPM = parseAbi([
  "function mint((address token0, address token1, uint24 fee, int24 tickLower, int24 tickUpper, uint256 amount0Desired, uint256 amount1Desired, uint256 amount0Min, uint256 amount1Min, address recipient, uint256 deadline)) payable returns (uint256 tokenId, uint128 liquidity, uint256 amount0, uint256 amount1)",
])
const SQRT_1 = 2n ** 96n
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
const symbolAt = (table: Record<string, Address>, address: string) => Object.keys(table).find((name) => same(table[name]!, address))

export interface Sent {
  readonly to: Address
  readonly data?: Hex
  readonly value?: bigint
  readonly nonce: number
}

export interface WorldOptions {
  readonly chainId?: number
  /** The wallet's ETH. */
  readonly balance?: bigint
  /** The faucet wallet's stock of a token, whole tokens; a million by default. */
  readonly stock?: Partial<Record<string, number>>
  /** False on a faucet wallet that has not approved anything yet. */
  readonly approved?: boolean
  readonly tick?: number
  /** Every pool listed again on the chain with this Custom range, as market 9000 + its first one's id. */
  readonly relisted?: { readonly lower: number; readonly upper: number }
  /** Sends the node refuses, by the address they go to. */
  readonly refuse?: (tx: Sent) => Error | null
  /** Transactions whose receipt never comes, and ones that revert, by nonce. */
  readonly stuck?: (tx: Sent) => boolean
  readonly reverts?: (tx: Sent) => boolean
}

const hashOf = (nonce: number) => pad(`0x${nonce.toString(16)}`) as Hex

export function world(options: WorldOptions = {}) {
  const sent: Sent[] = []
  const mined = new Set<number>()
  const stockOf = (symbol: string) => options.stock?.[symbol] ?? 1_000_000
  const decimalsOf = (symbol: string) => (["USDC", "USDT"].includes(symbol) ? 6 : 18)
  const read = (to: string, data: Hex): Hex => {
    const selector = data.slice(0, 10)
    const is = (signature: string) => selector === toFunctionSelector(signature)
    const symbol = symbolAt(TOKEN, to)
    const market = manifest.markets.find((m) => same(`0x${m.pool.slice(-40)}`, to))
    if (is("MINTER()")) return encodeFunctionResult({ abi: ABI, functionName: "MINTER", result: DEPLOYER })
    if (is("decimals()")) return encodeFunctionResult({ abi: ABI, functionName: "decimals", result: symbol ? decimalsOf(symbol) : 8 })
    if (is("balanceOf(address)") && symbol) return encodeFunctionResult({ abi: ABI, functionName: "balanceOf", result: BigInt(stockOf(symbol)) * 10n ** BigInt(decimalsOf(symbol)) })
    if (is("latestRoundData()")) return encodeFunctionResult({ abi: ABI, functionName: "latestRoundData", result: [1n, 100_000_000n, 0n, 0n, 1n] })
    const allowed = options.approved === false ? 0n : 2n ** 160n - 1n
    if (is("allowance(address,address)")) return encodeFunctionResult({ abi: ALLOWANCE, functionName: "allowance", result: allowed })
    if (is("allowance(address,address,address)")) return encodeFunctionResult({ abi: PERMIT_ALLOWANCE, functionName: "allowance", result: [allowed, 2 ** 48 - 1, 0] })
    if (is("fee()")) return encodeFunctionResult({ abi: ABI, functionName: "fee", result: 100 })
    if (is("tickSpacing()")) return encodeFunctionResult({ abi: ABI, functionName: "tickSpacing", result: 1 })
    if (is("slot0()")) return encodeFunctionResult({ abi: ABI, functionName: "slot0", result: [SQRT_1, options.tick ?? 0, 0, 0, 0, 0, true] })
    if (is("getSlot0(bytes32)")) return encodeFunctionResult({ abi: ABI, functionName: "getSlot0", result: [SQRT_1, options.tick ?? 0, 0, 0] })
    if (is("poolKey(bytes32)")) {
      const [id] = decodeFunctionData({ abi: ABI, data }).args as [Hex]
      const m = manifest.markets.find((x) => same(x.pool, id))!
      const [currency0, currency1] = m.tokens as [Address, Address]
      return encodeFunctionResult({ abi: ABI, functionName: "poolKey", result: { currency0, currency1, fee: 100, tickSpacing: 1, hooks: m.name.includes("loop") ? LOOP_HOOK : at(0) } })
    }
    if (is("marketsOf(bytes32)")) {
      const [id] = decodeFunctionData({ abi: ABI, data }).args as [Hex]
      const idOf = (kind: string) => BigInt(manifest.markets.find((x) => same(x.pool, id) && x.kind === kind)?.marketId ?? 0)
      const custom = idOf("custom-range")
      return encodeFunctionResult({ abi: ABI, functionName: "marketsOf", result: { fullRange: idOf("full-range"), customRange: options.relisted && custom ? 9_000n + custom : custom } })
    }
    if (is("getMarket(uint256)")) {
      const [id] = decodeFunctionData({ abi: ABI, data }).args as [bigint]
      const listed = manifest.markets.find((x) => x.marketId === String(id > 9_000n ? id - 9_000n : id))!
      const band = id > 9_000n ? options.relisted! : { lower: listed.bandLower, upper: listed.bandUpper }
      return encodeFunctionResult({
        abi: ABI,
        functionName: "getMarket",
        result: { pool: listed.pool as Hex, spoke: at(1), vaultToken: at(1), lpOracle: at(1), reserveId: 0n, priceReserveId0: 0n, priceReserveId1: 0n, bandLower: band.lower, bandUpper: band.upper, ltvBps: 0, unitDecimals: 18, kind: 1, active: true },
      })
    }
    if (is("EXECUTOR()") && same(to, LOOP_HOOK)) return encodeFunctionResult({ abi: ABI, functionName: "EXECUTOR", result: at(1) })
    if (is("POSITIONS()")) return encodeFunctionResult({ abi: ABI, functionName: "POSITIONS", result: WRAPPER })
    if (is("token0()") && market) return encodeFunctionResult({ abi: ABI, functionName: "token0", result: market.tokens[0] as Address })
    if (is("getReserves()")) return encodeFunctionResult({ abi: ABI, functionName: "getReserves", result: [10n ** 24n, 10n ** 24n, 0] })
    if (is("totalSupply()")) return encodeFunctionResult({ abi: ABI, functionName: "totalSupply", result: 10n ** 24n })
    if (is("previewDeposit(uint256)")) return encodeFunctionResult({ abi: ABI, functionName: "previewDeposit", result: (decodeFunctionData({ abi: ABI, data }).args as [bigint])[0] })
    if (is("maxDeposit(address)")) return encodeFunctionResult({ abi: ABI, functionName: "maxDeposit", result: 2n ** 256n - 1n })
    throw new Error("execution reverted")
  }
  const rpc: Rpc = {
    async request({ method, params }) {
      if (method === "eth_chainId") return `0x${(options.chainId ?? CHAIN_ID).toString(16)}`
      if (method === "eth_getBalance") return `0x${(options.balance ?? 0n).toString(16)}`
      if (method === "eth_getBlockByNumber") return { timestamp: "0x1000" }
      if (method !== "eth_call") throw new Error(`unexpected ${method}`)
      const { to, data } = (params as [{ to: Address; data: Hex }])[0]
      return read(to, data)
    },
  }
  const estimate = (tx: Sent) => {
    if (!tx.data) return
    const selector = tx.data.slice(0, 10)
    if (selector === toFunctionSelector("mint(address)")) {
      const transfers = sent.filter((x) => x.data?.startsWith(toFunctionSelector("transfer(address,uint256)")) && same((decodeFunctionData({ abi: ABI, data: x.data! }).args as [Address])[0], tx.to))
      if (transfers.length < 2 || !transfers.every((x) => mined.has(x.nonce))) throw new Error("execution reverted: UniswapV2: INSUFFICIENT_LIQUIDITY_MINTED")
    }
    if (selector === toFunctionSelector("wrap(address,uint256,address)")) {
      const [pair] = decodeFunctionData({ abi: ABI, data: tx.data }).args as [Address]
      if (!sent.some((x) => same(x.to, pair) && x.data?.startsWith(toFunctionSelector("mint(address)")) && mined.has(x.nonce))) throw new Error("execution reverted")
    }
  }
  const minter: Minter = {
    address: SIGNER,
    nonce: async () => 7 + sent.length,
    send: async (tx) => {
      const refused = options.refuse?.(tx)
      if (refused) throw refused
      estimate(tx)
      sent.push({ ...tx })
      return hashOf(tx.nonce)
    },
    confirmed: async (hash) => {
      const tx = sent.find((x) => x.nonce === Number(BigInt(hash)))!
      if (options.stuck?.(tx)) throw new Error(`Timed out while waiting for transaction with hash "${hash}" to be confirmed.`)
      mined.add(tx.nonce)
      return !options.reverts?.(tx)
    },
    status: async () => "unknown",
  }
  return { rpc, minter, sent }
}

export const TOKENS: TokenLine[] = SYMBOLS.map((symbol) => ({ symbol, amount: "10" }))

export const grantOptions = (chain: { rpc: Rpc; minter: Minter }, extra: Partial<ChainGrantOptions> = {}): ChainGrantOptions => ({
  rpc: chain.rpc,
  chainId: CHAIN_ID,
  minter: chain.minter,
  gasEth: "0.005",
  tokens: TOKENS,
  manifest: async () => manifest,
  umbrella,
  sleep: async () => undefined,
  ...extra,
})
