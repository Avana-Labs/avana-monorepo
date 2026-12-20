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
import { tokenDecimals, type Rpc } from "./chain"
import { resolveLine, type ExternalEntry } from "./manifest"
import type { TokenSupply } from "./supply"

/**
 * The LP a grant gives: one LoopHook Uniswap v4 position for a Loop market, and one collateral position per AMM venue
 * the chain's manifest lists (Uniswap v3, hookless Uniswap v4, Aerodrome Slipstream; Uniswap v2 has no wrapper path
 * here). Each is minted fresh by the faucet wallet (its pool tokens minted or taken from its stock: supply.ts) with the
 * wallet as the position's owner,
 * worth about LP_USD_EACH of each pool token, on the market's band so the RiskModule routes it to that market, and left
 * unpledged: the user pledges it in the app. Every address comes from the release manifest: the markets and their
 * integrations' LPVaults, and the `external` position managers, factories, Permit2 and StateView; a Loop market is a
 * Uniswap v4 market whose registered pool key names a LoopHook (a hook that answers EXECUTOR()).
 */

/** USD of each pool token per position: a position holds between about $1,000 and $2,000, whatever the pool's price. */
export const LP_USD_EACH = 1_000

/** One LP line: "Loop", or an integration kind ("uniswap-v3", "uniswap-v4", "slipstream") for that venue's position. */
export type LpRole = string

const VENUE_NAMES: Readonly<Record<string, string>> = { "uniswap-v3": "Uniswap v3", "uniswap-v4": "Uniswap v4", slipstream: "Slipstream", "uniswap-v2": "Uniswap v2" }
/** The venues a grant mints a position on, in grant order, when the manifest lists them. */
const MINTED_VENUES: readonly string[] = ["uniswap-v3", "uniswap-v4", "slipstream", "uniswap-v2"]

/** The step name and market label of a line: "Loop LP", "Uniswap v3 LP"… */
export const roleName = (role: LpRole) => (role === "Loop" ? "Loop" : (VENUE_NAMES[role] ?? role))

/** The manifest fields the LP lines read: Convex's `faucetGrants.chainManifest`. */
export interface LpManifest {
  readonly chainId: number
  readonly integrations: readonly { readonly integrationId: number; readonly kind: string; readonly lpVault: string }[]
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
  }[]
  readonly external: readonly ExternalEntry[]
}

/** The LP lines of a chain, in grant order: the Loop line, then one per venue its manifest lists. */
export const lpRoles = (m: LpManifest): readonly LpRole[] => [
  "Loop",
  ...MINTED_VENUES.filter((venue) => m.integrations.some((x) => x.kind === venue)),
]

type ManifestMarket = LpManifest["markets"][number]

interface PoolKey {
  readonly currency0: Address
  readonly currency1: Address
  readonly fee: number
  readonly tickSpacing: number
  readonly hooks: Address
}

export interface LpCandidate {
  readonly role: LpRole
  readonly market: ManifestMarket
  /** The integration kind: "uniswap-v3", "slipstream" or "uniswap-v4". */
  readonly venue: string
  readonly lpVault: Address
  /** Uniswap v4: the pool key the LPVault registered for the market's PoolId. */
  readonly key?: PoolKey
}

export interface LpTx {
  readonly to: Address
  readonly data: Hex
}

/** One position: the faucet wallet's preparation (mint the pool tokens to itself, approve), then the position mint. */
export interface LpPlan {
  readonly candidate: LpCandidate
  readonly prep: readonly LpTx[]
  readonly position: LpTx
  readonly detail: string
}

/**
 * The pair each line prefers, a different one per venue so the grant shows three pools: Loop the Stable USDC/USDT pair
 * (its Loop debt is GHO), hookless Uniswap v4 USDC/DAI, Uniswap v3 USDC/WETH. Each has a listed Sepolia market; a chain
 * without it falls back to another listed pair of that venue.
 */
export const PREFERRED_PAIRS: Readonly<Record<string, string>> = {
  Loop: "USDC/USDT",
  "uniswap-v4": "DAI/USDC",
  "uniswap-v3": "USDC/WETH",
  slipstream: "USDC/USDT",
}

const ERC20 = parseAbi(["function approve(address spender, uint256 amount) returns (bool)"])
const POOL = parseAbi(["function fee() view returns (uint24)", "function tickSpacing() view returns (int24)", "function factory() view returns (address)"])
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
const LOOP_HOOK = parseAbi(["function EXECUTOR() view returns (address)"])
const STATE_VIEW = parseAbi(["function getSlot0(bytes32 poolId) view returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee)"])
const PERMIT2 = parseAbi(["function approve(address token, address spender, uint160 amount, uint48 expiration)"])
const V4_POSM = parseAbi(["function modifyLiquidities(bytes unlockData, uint256 deadline) payable"])
/** PositionManager actions (v4-periphery `Actions`). */
const MINT_POSITION = 0x02
const SETTLE_PAIR = 0x0d
/** Permit2's unlimited amount: an allowance at type(uint160).max is never decreased. */
const MAX_UINT160 = 2n ** 160n - 1n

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

/**
 * The listed markets each line of the chain can mint, best first (lpRoles). Loop: a Uniswap v4 market on a LoopHook
 * pool, its preferred pair (PREFERRED_PAIRS) first, its Custom range market first. Each venue: a market of that
 * integration kind (hookless for Uniswap v4), its preferred pair first, its Full range market first. An empty list means none is listed.
 */
export async function lpCandidates(rpc: Rpc, m: LpManifest): Promise<Record<LpRole, LpCandidate[]>> {
  const roles = lpRoles(m)
  const ranked: Record<LpRole, { c: LpCandidate; score: number }[]> = Object.fromEntries(roles.map((r) => [r, []]))
  for (const market of m.markets) {
    const integration = m.integrations.find((x) => x.integrationId === market.integrationId)
    if (!integration) continue
    const lpVault = getAddress(integration.lpVault)
    const pair = market.tokens.map((t) => symbolOf(m.external, t) ?? t).sort().join("/")
    const score = (role: string, kindFirst: string) => (pair === PREFERRED_PAIRS[role] ? 0 : 100) + (market.kind === kindFirst ? 0 : 1)
    let key: PoolKey | undefined
    if (integration.kind === "uniswap-v4") {
      const registered = await read<PoolKey>(rpc, lpVault, V4_VAULT, "poolKey", [market.pool]).catch(() => null)
      if (!registered) continue
      key = registered
      if (BigInt(key.hooks) !== 0n) {
        const loopHook = await read<Address>(rpc, key.hooks, LOOP_HOOK, "EXECUTOR").then(() => true, () => false)
        if (loopHook) ranked.Loop!.push({ c: { role: "Loop", market, venue: integration.kind, lpVault, key }, score: score("Loop", "custom-range") })
        continue
      }
    }
    const list = integration.kind === "Loop" ? undefined : ranked[integration.kind]
    list?.push({ c: { role: integration.kind, market, venue: integration.kind, lpVault, ...(key ? { key } : {}) }, score: score(integration.kind, "full-range") })
  }
  const order = (list: { c: LpCandidate; score: number }[]) =>
    [...list].sort((a, b) => a.score - b.score || a.c.market.name.localeCompare(b.c.market.name)).map((x) => x.c)
  return Object.fromEntries(roles.map((r) => [r, order(ranked[r]!)]))
}

const usd = (n: number) => `$${n.toLocaleString("en-US")}`

/**
 * The transactions of one position: the faucet wallet gets LP_USD_EACH of each pool token (priced at the manifest's
 * primary USD feeds) by minting it to itself, or from its stock, and approves the venue's position manager (Uniswap v4:
 * through Permit2), then mints the position on the market's band with the wallet as its recipient. A pool token the
 * faucet wallet can neither mint nor take from its stock fails the plan; the stock is taken only by a plan that is made.
 */
export async function planLp(rpc: Rpc, m: LpManifest, c: LpCandidate, signer: Address, wallet: Address, supply: TokenSupply): Promise<LpPlan> {
  const { market } = c
  const name = `${market.name} (market ${market.integrationId}:${market.marketId})`
  const addresses = c.key ? [c.key.currency0, c.key.currency1] : market.tokens.map((t) => getAddress(t))
  const tokens: { address: Address; symbol: string; decimals: number; amount: bigint }[] = []
  for (const address of addresses) {
    if (BigInt(address) === 0n) throw new Error(`${name}: a native ETH pool; the faucet wallet mints test tokens only`)
    const symbol = symbolOf(m.external, address)
    if (!symbol) throw new Error(`${name}: pool token ${address} is not in the manifest`)
    const decimals = await tokenDecimals(rpc, getAddress(address))
    const line = await resolveLine(rpc, m.chainId, m.external, { symbol, usd: LP_USD_EACH })
    tokens.push({ address: getAddress(address), symbol, decimals, amount: parseUnits(line.amount, decimals) })
  }
  const [t0, t1] = tokens as [(typeof tokens)[number], (typeof tokens)[number]]
  const block = (await rpc.request({ method: "eth_getBlockByNumber", params: ["latest", false] })) as { timestamp: Hex }
  const now = BigInt(block.timestamp)
  const deadline = now + 3_600n
  const prep: LpTx[] = []
  const approve = (t: (typeof tokens)[number], spender: Address): LpTx => ({
    to: t.address,
    data: encodeFunctionData({ abi: ERC20, functionName: "approve", args: [spender, t.amount] }),
  })
  const common = {
    token0: t0.address, token1: t1.address, tickLower: market.bandLower, tickUpper: market.bandUpper,
    amount0Desired: t0.amount, amount1Desired: t1.amount, amount0Min: 0n, amount1Min: 0n, recipient: wallet, deadline,
  }
  let position: LpTx
  let venue: string
  if (c.venue === "uniswap-v3") {
    const npm = externalOf(m.external, "uniswap-v3", "NonfungiblePositionManager")
    const fee = await read<number>(rpc, `0x${market.pool.slice(-40)}`, POOL, "fee")
    prep.push(approve(t0, npm), approve(t1, npm))
    position = { to: npm, data: encodeFunctionData({ abi: UNI_NPM, functionName: "mint", args: [{ ...common, fee: Number(fee) }] }) }
    venue = "Uniswap v3"
  } else if (c.venue === "slipstream") {
    const pool = `0x${market.pool.slice(-40)}`
    const factory = await read<Address>(rpc, pool, POOL, "factory")
    const generation = m.external.find((e) => e.group === "slipstream" && /^CLFactory generation \d+$/.test(e.name) && e.address.toLowerCase() === factory.toLowerCase())?.name.split(" ").at(-1)
    if (generation === undefined) throw new Error(`${name}: the pool's factory ${factory} is no Slipstream CLFactory of the manifest`)
    const npm = externalOf(m.external, "slipstream", `NonfungiblePositionManager generation ${generation}`)
    const tickSpacing = await read<number>(rpc, pool, POOL, "tickSpacing")
    prep.push(approve(t0, npm), approve(t1, npm))
    position = { to: npm, data: encodeFunctionData({ abi: SLIP_NPM, functionName: "mint", args: [{ ...common, tickSpacing: Number(tickSpacing), sqrtPriceX96: 0n }] }) }
    venue = `Aerodrome Slipstream generation ${generation}`
  } else if (c.venue === "uniswap-v4" && c.key) {
    const key = c.key
    const posm = externalOf(m.external, "uniswap-v4", "PositionManager")
    const permit2 = externalOf(m.external, "uniswap-v4", "Permit2")
    const stateView = externalOf(m.external, "uniswap-v4", "StateView")
    const [sqrtP] = await read<readonly [bigint, number, number, number]>(rpc, stateView, STATE_VIEW, "getSlot0", [market.pool])
    // The most both amounts buy at the pool's price, less 1 % for the floating-point tick prices.
    const liquidity = (v4Liquidity(sqrtP, market.bandLower, market.bandUpper, t0.amount, t1.amount) * 99n) / 100n
    if (liquidity === 0n) throw new Error(`${name}: no liquidity for ${usd(LP_USD_EACH)} of each token`)
    // Unlimited allowances: the Loop line and this one both pull the same pool tokens through the same Permit2 →
    // PositionManager allowance, and every line's preparation is sent before any position mint. Exact amounts made the
    // second line's approvals overwrite the first's, so the first mint used up the allowance and the second reverted.
    for (const t of tokens) {
      prep.push(
        { to: t.address, data: encodeFunctionData({ abi: ERC20, functionName: "approve", args: [permit2, maxUint256] }) },
        { to: permit2, data: encodeFunctionData({ abi: PERMIT2, functionName: "approve", args: [t.address, posm, MAX_UINT160, Number(now + 86_400n)] }) },
      )
    }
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
      [[key.currency0, key.currency1, key.fee, key.tickSpacing, key.hooks], market.bandLower, market.bandUpper, liquidity, t0.amount, t1.amount, wallet, "0x"],
    )
    const pair = encodeAbiParameters([{ type: "address" }, { type: "address" }], [key.currency0, key.currency1])
    const unlockData = encodeAbiParameters([{ type: "bytes" }, { type: "bytes[]" }], [encodePacked(["uint8", "uint8"], [MINT_POSITION, SETTLE_PAIR]), [mintParams, pair]])
    position = { to: posm, data: encodeFunctionData({ abi: V4_POSM, functionName: "modifyLiquidities", args: [unlockData, deadline] }) }
    venue = BigInt(key.hooks) === 0n ? "Uniswap v4" : "Uniswap v4 LoopHook"
  } else if (c.venue === "uniswap-v2") {
    // A v2 pair's LP is an ERC-20 the LPVault takes wrapped as a position NFT: the faucet wallet sends both tokens to
    // the pair, mints the LP to itself, and wraps it for the wallet (the Borrow page's "Wrap LP tokens", Sepolia 4-1).
    const pair = getAddress(`0x${market.pool.slice(-40)}`)
    const wrapper = await read<Address>(rpc, c.lpVault, V2_VAULT, "POSITIONS")
    const token0 = await read<Address>(rpc, pair, V2_PAIR, "token0")
    const [a0, a1] = token0.toLowerCase() === t0.address.toLowerCase() ? [t0.amount, t1.amount] : [t1.amount, t0.amount]
    const [r0, r1] = await read<readonly [bigint, bigint, number]>(rpc, pair, V2_PAIR, "getReserves")
    const supplyLp = await read<bigint>(rpc, pair, V2_PAIR, "totalSupply")
    const minted =
      supplyLp === 0n || r0 === 0n || r1 === 0n
        ? sqrtBig(a0 * a1) - 1_000n
        : (a0 * supplyLp) / r0 < (a1 * supplyLp) / r1 ? (a0 * supplyLp) / r0 : (a1 * supplyLp) / r1
    // 1 % under what the pair mints, so the wrap never asks for more than the faucet wallet holds.
    const units = (minted * 99n) / 100n
    if (units <= 0n) throw new Error(`${name}: no liquidity for ${usd(LP_USD_EACH)} of each token`)
    prep.push(
      { to: t0.address, data: encodeFunctionData({ abi: V2_PAIR, functionName: "transfer", args: [pair, t0.amount] }) },
      { to: t1.address, data: encodeFunctionData({ abi: V2_PAIR, functionName: "transfer", args: [pair, t1.amount] }) },
      { to: pair, data: encodeFunctionData({ abi: V2_PAIR, functionName: "mint", args: [signer] }) },
      { to: pair, data: encodeFunctionData({ abi: ERC20, functionName: "approve", args: [wrapper, maxUint256] }) },
    )
    position = { to: wrapper, data: encodeFunctionData({ abi: V2_WRAPPER, functionName: "wrap", args: [pair, units, wallet] }) }
    venue = "Uniswap v2"
  } else {
    throw new Error(`${name}: no ${c.venue} position manager`)
  }
  // Last, so a plan that fails above takes nothing from the stock.
  const fund = await supply.provide(tokens, signer).catch((error: unknown) => {
    throw new Error(`${name}: ${error instanceof Error ? error.message : String(error)}`)
  })
  prep.unshift(...fund)
  const detail =
    `${name}, ${market.kind}, ${venue}: minted to the wallet, unpledged; up to ${formatUnits(t0.amount, t0.decimals)} ${t0.symbol} + ` +
    `${formatUnits(t1.amount, t1.decimals)} ${t1.symbol} (${usd(LP_USD_EACH)} each) on ticks [${market.bandLower}, ${market.bandUpper}]`
  return { candidate: c, prep, position, detail }
}
