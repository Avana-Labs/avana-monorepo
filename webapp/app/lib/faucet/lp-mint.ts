import "server-only"
import {
  decodeFunctionResult,
  encodeAbiParameters,
  encodeFunctionData,
  encodePacked,
  formatUnits,
  getAddress,
  maxUint256,
  parseAbi,
  parseUnits,
  type Address,
  type Hex,
} from "viem"
import { categorizeMarket } from "@/app/lib/markets/category"
import { lpLineName } from "@/app/lib/onboarding/grant-lines"
import { tokenDecimals, type Rpc } from "./chain"
import { loopDebtSymbol } from "./held-set"
import { resolveLine, type ExternalEntry } from "./manifest"
import { isTransientRpcError } from "./retry"

/**
 * The LPs a grant can give: one per pair of each Borrow section (a Spoke), on the pools the chain's manifest lists
 * (Uniswap v2, v3 and v4, Aerodrome Slipstream); a Uniswap v4 pool whose key names a LoopHook (a hook that answers
 * EXECUTOR()) is a Loop pool. Each position is minted fresh by the faucet wallet with the wallet as its owner, worth
 * about LP_USD_EACH of each pool token, inside the pool's Custom range so RiskModule.routeOf sends it to that market,
 * and left unpledged: the user pledges it in the app. Every address comes from the release manifest.
 */

/** USD of each pool token per position: a position holds between about $500 and $1,000, whatever the pool's price. */
export const LP_USD_EACH = 500

const VENUE_NAMES: Readonly<Record<string, string>> = { "uniswap-v4": "Uniswap v4", "uniswap-v3": "Uniswap v3", "uniswap-v2": "Uniswap v2", slipstream: "Slipstream" }
/** The venues a grant mints on, in grant order. */
const MINTED_VENUES: readonly string[] = Object.keys(VENUE_NAMES)

/** An amount of one token, in its units. */
export interface TokenAmount {
  readonly address: Address
  readonly symbol: string
  readonly decimals: number
  readonly amount: bigint
}

/** The manifest fields the LP lines read: Convex's `faucetGrants.chainManifest`. */
export interface LpManifest {
  readonly chainId: number
  readonly integrations: readonly {
    readonly integrationId: number
    readonly kind: string
    readonly lpVault: string
    /** Absent from an older Convex. */
    readonly riskModule?: string
  }[]
  readonly markets: readonly {
    readonly marketId: string
    readonly name: string
    readonly integrationId: number
    readonly kind: string
    /** bytes32: a v3/Slipstream pool address left-padded, or a Uniswap v4 PoolId. */
    readonly pool: string
    readonly tokens: readonly string[]
    readonly bandLower: number
    readonly bandUpper: number
    /** The market's Spoke (its Borrow section) and whether it takes pledges now; absent from an older Convex. */
    readonly spoke?: string
    readonly open?: boolean
  }[]
  readonly external: readonly ExternalEntry[]
}

type ManifestMarket = LpManifest["markets"][number]

interface PoolKey {
  readonly currency0: Address
  readonly currency1: Address
  readonly fee: number
  readonly tickSpacing: number
  readonly hooks: Address
}

/** A pool the faucet can mint an LP of, with the markets that list it. */
export interface LpPool {
  /** The grant line's name (lpLineName): the same for every fee tier of a pair on one Spoke. */
  readonly name: string
  readonly venue: string
  readonly lpVault: Address
  readonly loop: boolean
  /** The Borrow section it is in. */
  readonly section: string
  readonly pair: readonly [string, string]
  readonly markets: readonly ManifestMarket[]
  /** Uniswap v4: the pool key the LPVault registered for the PoolId; absent when it could not be read. */
  readonly key?: PoolKey
}

/** A Borrow row: a pair on its Spoke, with its pools, the first listed first. */
export interface LpRow {
  readonly name: string
  readonly section: string
  readonly loop: boolean
  readonly pair: readonly [string, string]
  readonly pools: readonly LpPool[]
}

/** A transaction of the faucet wallet. Two lines with the same `key` (an unlimited approval) share one. */
export interface LpTx {
  readonly to: Address
  readonly data: Hex
  readonly key?: string
}

/**
 * What a line sends: the tokens the faucet wallet needs first, then its rounds. A round is sent once the round before it
 * is mined (its gas is estimated on the chain's latest state); the last one puts the position in the wallet.
 */
export interface LinePlan {
  readonly needs: readonly TokenAmount[]
  readonly rounds: readonly (readonly LpTx[])[]
  readonly detail: string
}

const ERC20 = parseAbi([
  "function approve(address spender, uint256 amount) returns (bool)",
  "function allowance(address owner, address spender) view returns (uint256)",
])
const POOL = parseAbi(["function fee() view returns (uint24)", "function tickSpacing() view returns (int24)", "function factory() view returns (address)"])
const V3_SLOT0 = parseAbi(["function slot0() view returns (uint160 sqrtPriceX96, int24 tick)"])
const UNI_NPM = parseAbi([
  "function mint((address token0, address token1, uint24 fee, int24 tickLower, int24 tickUpper, uint256 amount0Desired, uint256 amount1Desired, uint256 amount0Min, uint256 amount1Min, address recipient, uint256 deadline)) payable returns (uint256 tokenId, uint128 liquidity, uint256 amount0, uint256 amount1)",
])
const SLIP_NPM = parseAbi([
  "function mint((address token0, address token1, int24 tickSpacing, int24 tickLower, int24 tickUpper, uint256 amount0Desired, uint256 amount1Desired, uint256 amount0Min, uint256 amount1Min, address recipient, uint256 deadline, uint160 sqrtPriceX96)) payable returns (uint256 tokenId, uint128 liquidity, uint256 amount0, uint256 amount1)",
])
const V4_VAULT = parseAbi(["function poolKey(bytes32 poolId) view returns ((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks))"])
const V2_PAIR = parseAbi([
  "function getReserves() view returns (uint112 reserve0, uint112 reserve1, uint32 blockTimestampLast)",
  "function totalSupply() view returns (uint256)",
  "function token0() view returns (address)",
  "function mint(address to) returns (uint256 liquidity)",
  "function transfer(address to, uint256 amount) returns (bool)",
])
const V2_VAULT = parseAbi(["function POSITIONS() view returns (address)"])
const V2_WRAPPER = parseAbi(["function wrap(address pair, uint256 amount, address to) returns (uint256 tokenId)"])
const RISK_MODULE = parseAbi([
  "function marketsOf(bytes32 pool) view returns ((uint256 fullRange, uint256 customRange))",
  "function getMarket(uint256 marketId) view returns ((bytes32 pool, address spoke, address vaultToken, address lpOracle, uint256 reserveId, uint256 priceReserveId0, uint256 priceReserveId1, int24 bandLower, int24 bandUpper, uint16 ltvBps, uint8 unitDecimals, uint8 kind, bool active))",
])
const LOOP_HOOK = parseAbi(["function EXECUTOR() view returns (address)"])
const STATE_VIEW = parseAbi(["function getSlot0(bytes32 poolId) view returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee)"])
const PERMIT2 = parseAbi([
  "function approve(address token, address spender, uint160 amount, uint48 expiration)",
  "function allowance(address owner, address token, address spender) view returns (uint160 amount, uint48 expiration, uint48 nonce)",
])
const V4_POSM = parseAbi(["function modifyLiquidities(bytes unlockData, uint256 deadline) payable"])
/** PositionManager actions (v4-periphery `Actions`). */
const MINT_POSITION = 0x02
const SETTLE_PAIR = 0x0d
/** Permit2's unlimited amount: an allowance at type(uint160).max is never decreased. */
const MAX_UINT160 = 2n ** 160n - 1n
/** Permit2's latest expiration: the approval is made once and every later grant skips it. */
const MAX_UINT48 = 2 ** 48 - 1

async function read<T>(rpc: Rpc, to: string, abi: readonly unknown[], functionName: string, args: readonly unknown[] = []): Promise<T> {
  const data = encodeFunctionData({ abi, functionName, args } as unknown as Parameters<typeof encodeFunctionData>[0])
  const out = (await rpc.request({ method: "eth_call", params: [{ to, data }, "latest"] })) as Hex
  return decodeFunctionResult({ abi, functionName, data: out } as unknown as Parameters<typeof decodeFunctionResult>[0]) as T
}

const symbolOf = (external: readonly ExternalEntry[], token: string) =>
  external.find((e) => e.group === "token" && e.address.toLowerCase() === token.toLowerCase())?.name

function externalOf(external: readonly ExternalEntry[], group: string, name: string): Address {
  const found = external.filter((e) => e.group === group && e.name === name)
  if (found.length !== 1) throw new Error(`the manifest needs exactly one ${group} ${name}`)
  return getAddress(found[0]!.address)
}

const Q96 = 2n ** 96n

/** ⌊√n⌋ of a bigint (Newton). */
function sqrtBig(n: bigint): bigint {
  if (n < 2n) return n
  let x = n
  let y = (x + 1n) / 2n
  while (y < x) {
    x = y
    y = (x + n / x) / 2n
  }
  return x
}

/** √(1.0001^tick) in Q64.96, in floating point (relative error near 1e-15; callers keep a margin). */
function sqrtAtTick(tick: number): bigint {
  return BigInt(Math.floor(Math.sqrt(Math.pow(1.0001, tick)) * 2 ** 96))
}

/** The most liquidity `a0` and `a1` buy on [lower, upper] at `sqrtP` (Q64.96), as `LiquidityAmounts` computes it. */
export function v4Liquidity(sqrtP: bigint, lower: number, upper: number, a0: bigint, a1: bigint): bigint {
  const sa = sqrtAtTick(lower)
  const sb = sqrtAtTick(upper)
  const for0 = (lo: bigint) => (a0 * ((lo * sb) / Q96)) / (sb - lo)
  const for1 = (hi: bigint) => (a1 * Q96) / (hi - sa)
  if (sqrtP <= sa) return for0(sa)
  if (sqrtP >= sb) return for1(sb)
  const l0 = for0(sqrtP)
  const l1 = for1(sqrtP)
  return l0 < l1 ? l0 : l1
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** Runs `work` on every item, at most `limit` at a time; the results keep the items' order. */
export async function mapLimit<T, R>(items: readonly T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length)
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++
        out[i] = await work(items[i]!)
      }
    }),
  )
  return out
}

/** How many reads of the chain a grant runs side by side. */
export const READS_AT_ONCE = 8

/** The two symbols of a pool, in the order its market's name gives them ("univ4-USDC-DAI-100" is USDC, then DAI). */
function pairOf(external: readonly ExternalEntry[], market: ManifestMarket): [string, string] | null {
  const symbols = market.tokens.map((token) => symbolOf(external, token))
  if (symbols.length !== 2 || !symbols[0] || !symbols[1]) return null
  const words = market.name.split(/[-/\s]+/)
  const at = (symbol: string) => (words.includes(symbol) ? words.indexOf(symbol) : words.length)
  return at(symbols[1]) < at(symbols[0]) ? [symbols[1], symbols[0]] : [symbols[0], symbols[1]]
}

/** The section of a market whose Spoke the manifest does not give: a pair of one price family, a governance token's, or blue-chip. */
function familyOf(pair: readonly [string, string]): string {
  const [a, b] = pair.map(categorizeMarket)
  if (a === b) return a!
  return a === "utility" || b === "utility" ? "utility" : "blue-chip"
}

/**
 * The Borrow rows the faucet can mint an LP for, Loop rows first, then Uniswap v4, v3 and v2. A pool with a token the
 * manifest does not name, native ETH, or a hook that is no LoopHook is left out. A pool key that cannot be read (a busy
 * RPC) keeps its row, by its market's name: its LP line then fails with its reason and is retried, never dropped.
 */
export async function lpRows(rpc: Rpc, m: LpManifest): Promise<LpRow[]> {
  const pools = new Map<string, ManifestMarket[]>()
  for (const market of m.markets) {
    const id = `${market.integrationId}:${market.pool.toLowerCase()}`
    pools.set(id, [...(pools.get(id) ?? []), market])
  }
  const poolOf = async (markets: ManifestMarket[]): Promise<LpPool | null> => {
    const market = markets[0]!
    const integration = m.integrations.find((x) => x.integrationId === market.integrationId)
    const pair = pairOf(m.external, market)
    if (!integration || !pair || !MINTED_VENUES.includes(integration.kind) || !markets.some((x) => x.open !== false)) return null
    if (market.tokens.some((token) => BigInt(token) === 0n)) return null
    const lpVault = getAddress(integration.lpVault)
    let key: PoolKey | undefined
    let loop = false
    if (integration.kind === "uniswap-v4") {
      loop = /(^|-)loop-/.test(market.name)
      try {
        key = await read<PoolKey>(rpc, lpVault, V4_VAULT, "poolKey", [market.pool])
        loop = BigInt(key.hooks) !== 0n
      } catch {
        // Read again when the line is planned.
      }
      if (key && loop) {
        const isLoopHook = await read<Address>(rpc, key.hooks, LOOP_HOOK, "EXECUTOR").then(() => true, (error: unknown) => isTransientRpcError(error))
        if (!isLoopHook) return null
      }
    }
    const section = market.spoke ? `spoke:${market.spoke.toLowerCase()}` : `${integration.integrationId}:${loop ? `loop:${loopDebtSymbol(pair)}:` : ""}${familyOf(pair)}`
    return { name: lpLineName(pair, VENUE_NAMES[integration.kind]!, loop), venue: integration.kind, lpVault, loop, section, pair, markets, ...(key ? { key } : {}) }
  }
  const found = (await mapLimit([...pools.values()], READS_AT_ONCE, poolOf)).filter((pool): pool is LpPool => pool !== null)
  const firstId = (pool: LpPool) => Math.min(...pool.markets.map((market) => Number(market.marketId)))
  const rows = new Map<string, LpPool[]>()
  for (const pool of found.sort((a, b) => firstId(a) - firstId(b))) rows.set(pool.name, [...(rows.get(pool.name) ?? []), pool])
  const order = (row: LpRow) => (row.loop ? -1 : MINTED_VENUES.indexOf(row.pools[0]!.venue))
  return [...rows.values()]
    .map((list) => ({ name: list[0]!.name, section: list[0]!.section, loop: list[0]!.loop, pair: list[0]!.pair, pools: list }))
    .sort((a, b) => order(a) - order(b))
}

/** The pair each line of a grant made before 21 Dec 2026 preferred, for its retry. */
const OLD_LINE_PAIRS: Readonly<Record<string, string>> = { Loop: "USDC/USDT", "Uniswap v4": "DAI/USDC", "Uniswap v3": "USDC/WETH", "Uniswap v2": "USDC/WETH", Slipstream: "USDC/USDT" }

/**
 * The row a recorded LP line is about: by its name, or by a name grants used before ("Loop univ4-loop-USDC-DAI LP",
 * "Loop LP", "Uniswap v3 LP"), so a failed line of an old record can still be retried.
 */
export function rowOfLine(rows: readonly LpRow[], line: string): LpRow | undefined {
  const named = rows.find((row) => row.name === line)
  if (named) return named
  const pool = /^Loop (.+) LP$/.exec(line)?.[1]
  if (pool) return rows.find((row) => row.loop && row.pools.some((x) => x.markets.some((market) => market.name === pool)))
  const role = / LP$/.test(line) ? line.slice(0, -" LP".length) : ""
  const preferred = OLD_LINE_PAIRS[role]
  if (!preferred) return undefined
  const list = rows.filter((row) => (role === "Loop" ? row.loop : !row.loop && VENUE_NAMES[row.pools[0]!.venue] === role))
  return list.find((row) => [...row.pair].sort().join("/") === preferred) ?? list[0]
}

/** The row, with one pool, of the market a "Get LP" names (`<integrationId>-<marketId>`). */
export function rowOfMarket(rows: readonly LpRow[], ref: string): { row: LpRow; market: ManifestMarket } | undefined {
  for (const row of rows) {
    for (const pool of row.pools) {
      const market = pool.markets.find((x) => `${x.integrationId}-${x.marketId}` === ref)
      if (market) return { row: { ...row, pools: [pool] }, market }
    }
  }
  return undefined
}

/**
 * The pool with the two markets RiskModule.routeOf uses now (S7-105). A pool listed again with a narrower Custom range
 * routes to that one only: an LP minted on the old band of a manifest not loaded since could never be pledged.
 */
export async function withLiveMarkets(rpc: Rpc, m: LpManifest, pool: LpPool): Promise<LpPool> {
  const listed = pool.markets[0]!
  const riskModule = m.integrations.find((x) => x.integrationId === listed.integrationId)?.riskModule
  if (!riskModule) return pool
  const now = await read<{ fullRange: bigint; customRange: bigint }>(rpc, riskModule, RISK_MODULE, "marketsOf", [listed.pool])
  const known = (id: bigint) => pool.markets.find((market) => market.marketId === String(id))
  const full = known(now.fullRange)
  const markets: ManifestMarket[] = full ? [full] : []
  if (now.customRange !== 0n) {
    const live = await read<{ bandLower: number; bandUpper: number; active: boolean }>(rpc, riskModule, RISK_MODULE, "getMarket", [now.customRange])
    markets.push({
      ...(known(now.customRange) ?? listed),
      marketId: String(now.customRange),
      kind: "custom-range",
      bandLower: Number(live.bandLower),
      bandUpper: Number(live.bandUpper),
      open: live.active && known(now.customRange)?.open !== false,
    })
  }
  return markets.length > 0 ? { ...pool, markets } : pool
}

/** The share of a Custom range left free on each side of a granted position. */
const BAND_MARGIN = 0.1

/**
 * The ticks a granted position takes in a market, on the pool's tick spacing; null when the market's band does not hold
 * the pool's price. Full range: exactly its ticks (RiskModule.routeOf). Custom range: inside the band with a tenth of
 * its width free on each side, so a rounding or a moved price never puts it outside; a side whose margin would leave
 * the price out goes up to the band's edge.
 */
export function ticksInBand(market: Pick<ManifestMarket, "kind" | "bandLower" | "bandUpper">, tick: number, spacing: number): { lower: number; upper: number } | null {
  if (market.kind === "full-range") return { lower: market.bandLower, upper: market.bandUpper }
  const up = (n: number) => Math.ceil(n / spacing) * spacing
  const down = (n: number) => Math.floor(n / spacing) * spacing
  const margin = Math.floor((market.bandUpper - market.bandLower) * BAND_MARGIN)
  const edge = { lower: up(market.bandLower), upper: down(market.bandUpper) }
  if (!(edge.lower <= tick && tick < edge.upper)) return null
  const inner = { lower: up(market.bandLower + margin), upper: down(market.bandUpper - margin) }
  return { lower: inner.lower <= tick ? inner.lower : edge.lower, upper: tick < inner.upper ? inner.upper : edge.upper }
}

/**
 * The market of a pool a position is minted for, and its ticks: the narrowest open Custom range that holds the price
 * (a pool can list an old wide one and a new narrow one), else Full range. `asked` is the market a "Get LP" names: its
 * kind is kept.
 */
export function pickRange(pool: Pick<LpPool, "markets">, tick: number, spacing: number, asked?: ManifestMarket) {
  const open = pool.markets.filter((market) => market.open !== false)
  const width = (market: ManifestMarket) => market.bandUpper - market.bandLower
  const custom = open.filter((market) => market.kind !== "full-range").sort((a, b) => width(a) - width(b))
  const full = open.filter((market) => market.kind === "full-range")
  for (const market of asked?.kind === "full-range" ? full : [...custom, ...full]) {
    const ticks = ticksInBand(market, tick, spacing)
    if (ticks) return { market, ...ticks }
  }
  throw new Error("no market listed holds the pool's price")
}

const usd = (n: number) => `$${n.toLocaleString("en-US")}`

/** The faucet wallet's unlimited approval of `spender` for `token`, or nothing when it has one already. */
async function approval(rpc: Rpc, token: Address, owner: Address, spender: Address, amount: bigint): Promise<LpTx[]> {
  const allowed = await read<bigint>(rpc, token, ERC20, "allowance", [owner, spender])
  if (allowed >= amount * 1_000n) return []
  return [{ to: token, data: encodeFunctionData({ abi: ERC20, functionName: "approve", args: [spender, maxUint256] }), key: `approve:${token}:${spender}` }]
}

/** The same through Permit2, which the Uniswap v4 PositionManager pulls with. */
async function permit2Approval(rpc: Rpc, permit2: Address, token: Address, owner: Address, spender: Address, amount: bigint, now: bigint): Promise<LpTx[]> {
  const [allowed, expiration] = await read<readonly [bigint, number, number]>(rpc, permit2, PERMIT2, "allowance", [owner, token, spender])
  if (allowed >= amount * 1_000n && BigInt(expiration) > now + 86_400n) return []
  return [{ to: permit2, data: encodeFunctionData({ abi: PERMIT2, functionName: "approve", args: [token, spender, MAX_UINT160, MAX_UINT48] }), key: `permit2:${token}:${spender}` }]
}

/**
 * The transactions of one position of `pool` for `wallet`: LP_USD_EACH of each pool token (priced at the manifest's
 * primary USD feeds), the approvals `signer` has not given yet, and the position, minted with the wallet as its
 * owner on the ticks pickRange gives in the markets the chain routes to now. Reads only: worker.ts draws the tokens and sends the transactions.
 */
export async function planLp(rpc: Rpc, m: LpManifest, listed: LpPool, signer: Address, wallet: Address, asked?: ManifestMarket): Promise<LinePlan> {
  const pool = await withLiveMarkets(rpc, m, listed)
  const poolId = pool.markets[0]!.pool
  const poolAddress = getAddress(`0x${poolId.slice(-40)}`)
  const key = pool.venue === "uniswap-v4" ? (pool.key ?? (await read<PoolKey>(rpc, pool.lpVault, V4_VAULT, "poolKey", [poolId]))) : undefined
  const addresses = key ? [key.currency0, key.currency1] : pool.markets[0]!.tokens.map((token) => getAddress(token))
  const [t0, t1] = (await Promise.all(
    addresses.map(async (address) => {
      const symbol = symbolOf(m.external, address)
      if (!symbol) throw new Error(`pool token ${address} is not in the manifest`)
      const decimals = await tokenDecimals(rpc, getAddress(address))
      const line = await resolveLine(rpc, m.chainId, m.external, { symbol, usd: LP_USD_EACH })
      return { address: getAddress(address), symbol, decimals, amount: parseUnits(line.amount, decimals) }
    }),
  )) as [TokenAmount, TokenAmount]
  const tokens = [t0, t1]
  const block = (await rpc.request({ method: "eth_getBlockByNumber", params: ["latest", false] })) as { timestamp: Hex }
  const now = BigInt(block.timestamp)
  const deadline = now + 3_600n
  const approvals = async (spender: Address) => (await Promise.all(tokens.map((t) => approval(rpc, t.address, signer, spender, t.amount)))).flat()
  const detail = (market: ManifestMarket, venue: string, lower: number, upper: number) =>
    `${market.name} (market ${market.integrationId}:${market.marketId}), ${market.kind}, ${venue}: minted to the wallet, unpledged; ` +
    `up to ${formatUnits(t0.amount, t0.decimals)} ${t0.symbol} + ${formatUnits(t1.amount, t1.decimals)} ${t1.symbol} (${usd(LP_USD_EACH)} each) on ticks [${lower}, ${upper}]`

  if (pool.venue === "uniswap-v2") {
    // A v2 pair's LP is an ERC-20 the LPVault takes wrapped as a position NFT: the faucet wallet sends both tokens to
    // the pair, mints the LP to itself, and wraps it for the wallet (the Borrow page's "Wrap LP tokens", Sepolia 4-1).
    // Three rounds: the pair refuses to mint until the tokens are in it, and the wrapper pulls LP that must exist.
    const wrapper = await read<Address>(rpc, pool.lpVault, V2_VAULT, "POSITIONS")
    const token0 = await read<Address>(rpc, poolAddress, V2_PAIR, "token0")
    const [a0, a1] = same(token0, t0.address) ? [t0.amount, t1.amount] : [t1.amount, t0.amount]
    const [r0, r1] = await read<readonly [bigint, bigint, number]>(rpc, poolAddress, V2_PAIR, "getReserves")
    const supplyLp = await read<bigint>(rpc, poolAddress, V2_PAIR, "totalSupply")
    const minted =
      supplyLp === 0n || r0 === 0n || r1 === 0n
        ? sqrtBig(a0 * a1) - 1_000n
        : (a0 * supplyLp) / r0 < (a1 * supplyLp) / r1 ? (a0 * supplyLp) / r0 : (a1 * supplyLp) / r1
    // 1 % under what the pair mints, so the wrap never asks for more than the faucet wallet holds.
    const units = (minted * 99n) / 100n
    if (units <= 0n) throw new Error(`no liquidity for ${usd(LP_USD_EACH)} of each token`)
    const send = (t: TokenAmount): LpTx => ({ to: t.address, data: encodeFunctionData({ abi: V2_PAIR, functionName: "transfer", args: [poolAddress, t.amount] }) })
    const market = pickRange(pool, 0, 1, pool.markets.find((x) => x.kind === "full-range")).market
    return {
      needs: tokens,
      rounds: [
        [send(t0), send(t1), ...(await approval(rpc, poolAddress, signer, wrapper, units))],
        [{ to: poolAddress, data: encodeFunctionData({ abi: V2_PAIR, functionName: "mint", args: [signer] }) }],
        [{ to: wrapper, data: encodeFunctionData({ abi: V2_WRAPPER, functionName: "wrap", args: [poolAddress, units, wallet] }) }],
      ],
      detail: detail(market, "Uniswap v2", market.bandLower, market.bandUpper),
    }
  }

  if (key) {
    const posm = externalOf(m.external, "uniswap-v4", "PositionManager")
    const permit2 = externalOf(m.external, "uniswap-v4", "Permit2")
    const stateView = externalOf(m.external, "uniswap-v4", "StateView")
    const [sqrtP, tick] = await read<readonly [bigint, number, number, number]>(rpc, stateView, STATE_VIEW, "getSlot0", [poolId])
    const { market, lower, upper } = pickRange(pool, Number(tick), Number(key.tickSpacing), asked)
    // The most both amounts buy at the pool's price, less 1 % for the floating-point tick prices.
    const liquidity = (v4Liquidity(sqrtP, lower, upper, t0.amount, t1.amount) * 99n) / 100n
    if (liquidity === 0n) throw new Error(`no liquidity for ${usd(LP_USD_EACH)} of each token`)
    // Unlimited allowances, shared by every Uniswap v4 line: exact amounts made one line's approval overwrite another's,
    // so the second mint reverted.
    const approve = (
      await Promise.all(tokens.map(async (t) => [...(await approval(rpc, t.address, signer, permit2, t.amount)), ...(await permit2Approval(rpc, permit2, t.address, signer, posm, t.amount, now))]))
    ).flat()
    const mintParams = encodeAbiParameters(
      [
        { type: "tuple", components: [{ type: "address" }, { type: "address" }, { type: "uint24" }, { type: "int24" }, { type: "address" }] },
        { type: "int24" },
        { type: "int24" },
        { type: "uint256" },
        { type: "uint128" },
        { type: "uint128" },
        { type: "address" },
        { type: "bytes" },
      ],
      [[key.currency0, key.currency1, key.fee, key.tickSpacing, key.hooks], lower, upper, liquidity, t0.amount, t1.amount, wallet, "0x"],
    )
    const settle = encodeAbiParameters([{ type: "address" }, { type: "address" }], [key.currency0, key.currency1])
    const unlockData = encodeAbiParameters([{ type: "bytes" }, { type: "bytes[]" }], [encodePacked(["uint8", "uint8"], [MINT_POSITION, SETTLE_PAIR]), [mintParams, settle]])
    return {
      needs: tokens,
      rounds: [approve, [{ to: posm, data: encodeFunctionData({ abi: V4_POSM, functionName: "modifyLiquidities", args: [unlockData, deadline] }) }]],
      detail: detail(market, pool.loop ? "Uniswap v4 LoopHook" : "Uniswap v4", lower, upper),
    }
  }

  const tickSpacing = Number(await read<number>(rpc, poolAddress, POOL, "tickSpacing"))
  const [, tick] = await read<readonly [bigint, number]>(rpc, poolAddress, V3_SLOT0, "slot0")
  const { market, lower, upper } = pickRange(pool, Number(tick), tickSpacing, asked)
  const common = {
    token0: t0.address, token1: t1.address, tickLower: lower, tickUpper: upper,
    amount0Desired: t0.amount, amount1Desired: t1.amount, amount0Min: 0n, amount1Min: 0n, recipient: wallet, deadline,
  }
  if (pool.venue === "slipstream") {
    const factory = await read<Address>(rpc, poolAddress, POOL, "factory")
    const generation = m.external.find((e) => e.group === "slipstream" && /^CLFactory generation \d+$/.test(e.name) && same(e.address, factory))?.name.split(" ").at(-1)
    if (generation === undefined) throw new Error(`the pool's factory ${factory} is no Slipstream CLFactory of the manifest`)
    const npm = externalOf(m.external, "slipstream", `NonfungiblePositionManager generation ${generation}`)
    return {
      needs: tokens,
      rounds: [await approvals(npm), [{ to: npm, data: encodeFunctionData({ abi: SLIP_NPM, functionName: "mint", args: [{ ...common, tickSpacing, sqrtPriceX96: 0n }] }) }]],
      detail: detail(market, `Aerodrome Slipstream generation ${generation}`, lower, upper),
    }
  }
  const npm = externalOf(m.external, "uniswap-v3", "NonfungiblePositionManager")
  const fee = Number(await read<number>(rpc, poolAddress, POOL, "fee"))
  return {
    needs: tokens,
    rounds: [await approvals(npm), [{ to: npm, data: encodeFunctionData({ abi: UNI_NPM, functionName: "mint", args: [{ ...common, fee }] }) }]],
    detail: detail(market, "Uniswap v3", lower, upper),
  }
}
