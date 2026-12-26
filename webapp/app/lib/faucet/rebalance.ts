import "server-only"
import { decodeFunctionResult, encodeFunctionData, getAddress, parseAbi, type Address, type Hex } from "viem"
import {
  encodeUniversalRouterExecute,
  encodeV3Path,
  MSG_SENDER,
  UR_COMMAND,
  v3SwapExactInInput,
  v4SwapInput,
} from "@/app/lib/swap-system/providers/universal-router"
import { checkChain, tokenBalance, tokenDecimals, type Rpc } from "./chain"
import type { ChainGrantOptions } from "./grant"
import { mapLimit, READS_AT_ONCE, type LpManifest } from "./lp-mint"
import { primaryFeed, staleFeedHours, type ExternalEntry } from "./manifest"
import {
  cappedInput,
  clSwapExactIn,
  clSwapToPrice,
  feedSqrtPriceX96,
  minOut,
  priceGapBps,
  priceOf,
  v2SqrtPriceX96,
  v2SwapExactIn,
  v2SwapToPrice,
  type FeedPrice,
  type PoolSwap,
} from "./rebalance-math"
import { TX_GAS_CAP, type Call, type FaucetWallets } from "./wallets"

/**
 * Brings the chain's listed pools (Uniswap v2, v3 and v4) back to their tokens' primary USD feeds with swaps from the
 * faucet wallet: each pool outside the tolerance gets one exact-input swap toward the feed price, worth at most
 * `maxUsdPerPool` and half the faucet wallet's stock of the token sold, with a minimum output that makes the swap
 * revert rather than push the price past the feed. A dry run reads and plans only.
 */

export interface RebalanceSettings {
  readonly dryRun: boolean
  readonly toleranceBps: number
  readonly maxUsdPerPool: number
  readonly maxUsdTotal: number
  readonly slippageBps: number
  /** Market names or pool ids to look at; all pools when absent. */
  readonly only?: readonly string[]
  /** No swap is sent after this long; the pools left are reported as not reached. */
  readonly sendForMs: number
  readonly receiptWaitMs: number
  readonly now?: () => number
  readonly sleep?: (ms: number) => Promise<void>
  /** The faucet wallet's grant lane, held while a real run sends, so no grant shares its nonce. */
  readonly lane?: RebalanceLane
}

/**
 * The faucet queue's lane 0 (the faucet wallet's own), held for a run: `hold` refuses while a grant is being sent.
 * `sent` records a swap before it is broadcast: one still unmined when the hold lapses is followed by the next grant
 * worker, and ended at a higher fee if no block takes it.
 */
export interface RebalanceLane {
  hold(): Promise<void>
  sent(tx: { hash: string; nonce: number }): Promise<void>
  release(): Promise<void>
}

export const REBALANCE_DEFAULTS: Omit<RebalanceSettings, "dryRun"> = {
  toleranceBps: 50,
  maxUsdPerPool: 25_000,
  maxUsdTotal: 200_000,
  slippageBps: 100,
  // The route has 300 s: the last send's 60 s receipt wait and the reads around it fit after 150 s.
  sendForMs: 150_000,
  receiptWaitMs: 60_000,
}

export interface PoolReport {
  readonly pool: string
  readonly market: string
  readonly venue: string
  readonly pair?: string
  readonly feedPrice?: number
  readonly priceBefore?: number
  readonly gapBeforeBps?: number
  readonly status: "in-band" | "planned" | "swapped" | "skipped" | "failed" | "not-reached"
  readonly swap?: {
    readonly sell: string
    readonly amountIn: string
    readonly buy: string
    readonly expectedOut: string
    readonly minOut: string
    readonly usd: number
    readonly capped: boolean
    readonly expectedGapAfterBps: number
  }
  readonly priceAfter?: number
  readonly gapAfterBps?: number
  readonly txHash?: string
  readonly reason?: string
}

export interface RebalanceReport {
  readonly chainId: number
  readonly wallet: string
  readonly dryRun: boolean
  readonly toleranceBps: number
  readonly pools: readonly PoolReport[]
}

type Venue = "uniswap-v2" | "uniswap-v3" | "uniswap-v4"
const VENUES: readonly string[] = ["uniswap-v2", "uniswap-v3", "uniswap-v4"]

interface PoolToken {
  readonly address: Address
  readonly symbol: string
  readonly decimals: number
  readonly feed: FeedPrice & { readonly updatedAt?: bigint }
}

interface PoolKey {
  readonly currency0: Address
  readonly currency1: Address
  readonly fee: number
  readonly tickSpacing: number
  readonly hooks: Address
}

interface PoolState {
  readonly id: string
  readonly market: string
  readonly venue: Venue
  readonly token0: PoolToken
  readonly token1: PoolToken
  readonly sqrtPrice: bigint
  readonly address?: Address
  readonly reserves?: readonly [bigint, bigint]
  readonly liquidity?: bigint
  readonly feePips: number
  readonly key?: PoolKey
}

const ERC20 = parseAbi([
  "function approve(address spender, uint256 amount) returns (bool)",
  "function allowance(address owner, address spender) view returns (uint256)",
])
const V2_PAIR = parseAbi([
  "function getReserves() view returns (uint112 reserve0, uint112 reserve1, uint32 blockTimestampLast)",
  "function token0() view returns (address)",
  "function token1() view returns (address)",
])
const V2_ROUTER = parseAbi([
  "function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline) returns (uint256[] amounts)",
])
const V3_POOL = parseAbi([
  "function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16, uint16, uint16, uint8, bool)",
  "function liquidity() view returns (uint128)",
  "function fee() view returns (uint24)",
  "function token0() view returns (address)",
  "function token1() view returns (address)",
])
const V4_VAULT = parseAbi(["function poolKey(bytes32 poolId) view returns ((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks))"])
const STATE_VIEW = parseAbi([
  "function getSlot0(bytes32 poolId) view returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee)",
  "function getLiquidity(bytes32 poolId) view returns (uint128 liquidity)",
])
const PERMIT2 = parseAbi([
  "function approve(address token, address spender, uint160 amount, uint48 expiration)",
  "function allowance(address owner, address token, address spender) view returns (uint160 amount, uint48 expiration, uint48 nonce)",
])
const MAX_UINT160 = 2n ** 160n - 1n
/** The fee a Uniswap v2 pair keeps of each input. */
const V2_FEE_BPS = 30

async function read<T>(rpc: Rpc, to: string, abi: readonly unknown[], functionName: string, args: readonly unknown[] = []): Promise<T> {
  const data = encodeFunctionData({ abi, functionName, args } as unknown as Parameters<typeof encodeFunctionData>[0])
  const out = (await rpc.request({ method: "eth_call", params: [{ to, data }, "latest"] })) as Hex
  return decodeFunctionResult({ abi, functionName, data: out } as unknown as Parameters<typeof decodeFunctionResult>[0]) as T
}

function externalOf(external: readonly ExternalEntry[], group: string, name: string): Address {
  const found = external.filter((e) => e.group === group && e.name === name)
  if (found.length !== 1) throw new Error(`the manifest needs exactly one ${group} ${name}`)
  return getAddress(found[0]!.address)
}

const messageOf = (error: unknown) => String(error instanceof Error ? error.message : error).replace(/\bhttps?:\/\/\S+/g, "<rpc>").slice(0, 300)

async function tokenOf(rpc: Rpc, external: readonly ExternalEntry[], address: string): Promise<PoolToken> {
  if (BigInt(address) === 0n) throw new Error("a native ETH pool: left alone")
  const symbol = external.find((e) => e.group === "token" && e.address.toLowerCase() === address.toLowerCase())?.name
  if (!symbol) throw new Error(`token ${address} is not in the manifest`)
  const [decimals, feed] = await Promise.all([tokenDecimals(rpc, getAddress(address)), primaryFeed(rpc, external, symbol)])
  return { address: getAddress(address), symbol, decimals, feed }
}

type Listed = { id: string; market: string; venue: Venue; lpVault: Address }

/** Every pool the manifest lists on a Uniswap venue, once. */
export function listedPools(m: Pick<LpManifest, "markets" | "integrations">): Listed[] {
  const seen = new Map<string, Listed>()
  for (const market of m.markets) {
    const integration = m.integrations.find((x) => x.integrationId === market.integrationId)
    if (!integration || !VENUES.includes(integration.kind)) continue
    const key = `${integration.kind}:${market.pool.toLowerCase()}`
    if (!seen.has(key)) seen.set(key, { id: market.pool, market: market.name, venue: integration.kind as Venue, lpVault: getAddress(integration.lpVault) })
  }
  return [...seen.values()]
}

const pairAddress = (id: string) => getAddress(`0x${id.slice(-40)}`)

async function readPool(rpc: Rpc, m: LpManifest, listed: Listed): Promise<PoolState> {
  const base = { id: listed.id, market: listed.market, venue: listed.venue }
  if (listed.venue === "uniswap-v4") {
    const stateView = externalOf(m.external, "uniswap-v4", "StateView")
    const key = await read<PoolKey>(rpc, listed.lpVault, V4_VAULT, "poolKey", [listed.id])
    const [[sqrtPrice, , , lpFee], liquidity, token0, token1] = await Promise.all([
      read<readonly [bigint, number, number, number]>(rpc, stateView, STATE_VIEW, "getSlot0", [listed.id]),
      read<bigint>(rpc, stateView, STATE_VIEW, "getLiquidity", [listed.id]),
      tokenOf(rpc, m.external, key.currency0),
      tokenOf(rpc, m.external, key.currency1),
    ])
    return { ...base, token0, token1, sqrtPrice, liquidity, feePips: Number(lpFee), key }
  }
  const address = pairAddress(listed.id)
  const abi = listed.venue === "uniswap-v2" ? V2_PAIR : V3_POOL
  const [a0, a1] = await Promise.all([read<Address>(rpc, address, abi, "token0"), read<Address>(rpc, address, abi, "token1")])
  const [token0, token1] = await Promise.all([tokenOf(rpc, m.external, a0), tokenOf(rpc, m.external, a1)])
  if (listed.venue === "uniswap-v2") {
    const [r0, r1] = await read<readonly [bigint, bigint, number]>(rpc, address, V2_PAIR, "getReserves")
    return { ...base, token0, token1, address, reserves: [r0, r1], sqrtPrice: v2SqrtPriceX96(r0, r1), feePips: V2_FEE_BPS * 100 }
  }
  const [[sqrtPrice], liquidity, fee] = await Promise.all([
    read<readonly [bigint, number]>(rpc, address, V3_POOL, "slot0"),
    read<bigint>(rpc, address, V3_POOL, "liquidity"),
    read<number>(rpc, address, V3_POOL, "fee"),
  ])
  return { ...base, token0, token1, address, sqrtPrice, liquidity, feePips: Number(fee) }
}

const usdOf = (token: PoolToken) => Number(token.feed.answer) / 10 ** token.feed.decimals
const units = (amount: bigint, decimals: number) => (Number(amount) / 10 ** decimals).toString()

interface Plan {
  readonly swap: PoolSwap
  readonly ideal: PoolSwap
  readonly sell: PoolToken
  readonly buy: PoolToken
  readonly usd: number
}

/** The swap toward the feed price for a pool, cut down to the caps and the stock the faucet wallet can spare. */
export function planSwap(state: PoolState, sqrtTarget: bigint, held: (token: PoolToken) => bigint, maxUsd: number): Plan {
  const ideal = state.reserves
    ? v2SwapToPrice(state.reserves[0], state.reserves[1], sqrtTarget, V2_FEE_BPS)
    : clSwapToPrice(state.sqrtPrice, sqrtTarget, state.liquidity ?? 0n, state.feePips)
  const sell = ideal.zeroForOne ? state.token0 : state.token1
  const buy = ideal.zeroForOne ? state.token1 : state.token0
  const perUnit = usdOf(sell) / 10 ** sell.decimals
  // Half the stock at most: the grants keep the rest.
  const amountIn = cappedInput(ideal.amountIn, perUnit, maxUsd, held(sell) / 2n)
  const swap =
    amountIn === ideal.amountIn
      ? ideal
      : state.reserves
        ? v2SwapExactIn(state.reserves[0], state.reserves[1], ideal.zeroForOne, amountIn, V2_FEE_BPS)
        : clSwapExactIn(state.sqrtPrice, state.liquidity ?? 0n, state.feePips, ideal.zeroForOne, amountIn)
  return { swap, ideal, sell, buy, usd: Number(amountIn) * perUnit }
}

async function swapCalls(rpc: Rpc, m: LpManifest, state: PoolState, plan: Plan, wallet: Address, minimum: bigint, deadline: bigint): Promise<Call[]> {
  const { sell, buy, swap } = plan
  const calls: Call[] = []
  // Exact amounts: the faucet wallet never leaves a standing allowance. A token that refuses to change a non-zero allowance is set to 0 first.
  const approve = async (spender: Address) => {
    const allowed = await read<bigint>(rpc, sell.address, ERC20, "allowance", [wallet, spender])
    if (allowed >= swap.amountIn) return
    if (allowed > 0n) calls.push({ to: sell.address, data: encodeFunctionData({ abi: ERC20, functionName: "approve", args: [spender, 0n] }) })
    calls.push({ to: sell.address, data: encodeFunctionData({ abi: ERC20, functionName: "approve", args: [spender, swap.amountIn] }) })
  }
  if (state.venue === "uniswap-v2") {
    const router = externalOf(m.external, "uniswap-v2", "UniswapV2Router02")
    await approve(router)
    calls.push({
      to: router,
      data: encodeFunctionData({ abi: V2_ROUTER, functionName: "swapExactTokensForTokens", args: [swap.amountIn, minimum, [sell.address, buy.address], wallet, deadline] }),
    })
    return calls
  }
  const router = externalOf(m.external, "uniswap-v4", "UniversalRouter")
  const permit2 = externalOf(m.external, "uniswap-v4", "Permit2")
  await approve(permit2)
  const [allowed, expiration] = await read<readonly [bigint, number, number]>(rpc, permit2, PERMIT2, "allowance", [wallet, sell.address, router])
  if (allowed < swap.amountIn || BigInt(expiration) < deadline) {
    const amount = swap.amountIn > MAX_UINT160 ? MAX_UINT160 : swap.amountIn
    calls.push({ to: permit2, data: encodeFunctionData({ abi: PERMIT2, functionName: "approve", args: [sell.address, router, amount, Number(deadline)] }) })
  }
  const command =
    state.venue === "uniswap-v3"
      ? {
          command: UR_COMMAND.V3_SWAP_EXACT_IN,
          input: v3SwapExactInInput({ recipient: MSG_SENDER, amountIn: swap.amountIn, amountOutMin: minimum, path: encodeV3Path([sell.address, buy.address], [state.feePips]), payerIsUser: true }),
        }
      : {
          command: UR_COMMAND.V4_SWAP,
          input: v4SwapInput({
            params: {
              currencyIn: sell.address,
              path: [{ intermediateCurrency: buy.address, fee: state.key!.fee, tickSpacing: state.key!.tickSpacing, hooks: state.key!.hooks, hookData: "0x" }],
              amountIn: swap.amountIn,
              amountOutMinimum: minimum,
            },
            currencyOut: buy.address,
            minAmountOut: minimum,
            fee: null,
          }),
        }
  calls.push({ to: router, data: encodeUniversalRouterExecute([command], deadline) })
  return calls
}

async function nonceAt(rpc: Rpc, wallet: Address, block: "latest" | "pending"): Promise<number> {
  return Number(BigInt((await rpc.request({ method: "eth_getTransactionCount", params: [wallet, block] })) as Hex))
}

/** Signs and sends one batch from the faucet wallet, and waits for its block. */
async function send(rpc: Rpc, wallets: FaucetWallets, calls: readonly Call[], settings: RebalanceSettings): Promise<{ hash: Hex; status: "success" | "reverted" | null }> {
  const wallet = wallets.address(0)
  const [latest, pending] = await Promise.all([nonceAt(rpc, wallet, "latest"), nonceAt(rpc, wallet, "pending")])
  // A grant's transaction in flight on the same wallet would be replaced by this one.
  if (pending > latest) throw new Error("the faucet wallet has a transaction in flight: run again in a minute")
  if (!(await wallets.delegated(0))) throw new Error("the faucet wallet is not delegated yet: run one grant first")
  const estimate = await wallets.estimate(0, calls)
  const gas = (estimate * 12n) / 10n > TX_GAS_CAP ? TX_GAS_CAP : (estimate * 12n) / 10n
  const { hash, raw } = await wallets.sign(0, { calls, nonce: latest, gas })
  if (settings.lane) await settings.lane.sent({ hash, nonce: latest }).catch((error: unknown) => Promise.reject(new LaneBusy(messageOf(error))))
  const now = settings.now ?? Date.now
  const sleep = settings.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const until = now() + settings.receiptWaitMs
  try {
    await wallets.broadcast(raw)
    for (;;) {
      const status = await wallets.receipt(hash)
      if (status !== null || now() >= until) return { hash, status }
      await sleep(3_000)
    }
  } catch (error) {
    // Recorded on the lane with no receipt read: it may be in flight, so the lane keeps its record.
    throw new SentUnsettled(hash, messageOf(error))
  }
}

const pairName = (state: PoolState) => `${state.token0.symbol}/${state.token1.symbol}`
const round = (n: number) => Math.round(n * 100) / 100
const priceOfState = (state: PoolState, sqrt: bigint) => priceOf(sqrt, state.token0.decimals, state.token1.decimals)

export async function rebalancePools(options: ChainGrantOptions, settings: RebalanceSettings): Promise<RebalanceReport> {
  const { rpc, wallets } = options
  const now = settings.now ?? Date.now
  const startedAt = now()
  await checkChain(rpc, options.chainId)
  const m = await options.manifest()
  if (!m) throw new Error("the chain has no manifest")
  const wallet = wallets.address(0)
  const wanted = settings.only?.map((s) => s.toLowerCase())
  const listed = listedPools(m).filter((p) => !wanted || wanted.includes(p.market.toLowerCase()) || wanted.includes(p.id.toLowerCase()))
  const states = await mapLimit(listed, READS_AT_ONCE, async (p): Promise<{ listed: Listed; state: PoolState } | { listed: Listed; error: string }> => {
    try {
      return { listed: p, state: await readPool(rpc, m, p) }
    } catch (error) {
      return { listed: p, error: messageOf(error) }
    }
  })
  const block = (await rpc.request({ method: "eth_getBlockByNumber", params: ["latest", false] })) as { timestamp: Hex }
  const blockTime = BigInt(block.timestamp)
  const deadline = blockTime + 1_800n
  const reports: PoolReport[] = []
  const pending: { listed: Listed; state: PoolState; target: bigint; gap: number; feedPrice: number }[] = []
  for (const entry of states) {
    if (!("state" in entry)) {
      reports.push({ pool: entry.listed.id, market: entry.listed.market, venue: entry.listed.venue, status: "skipped", reason: entry.error })
      continue
    }
    const state = entry.state
    // A stale feed is no price to move a pool to.
    const stale = [state.token0, state.token1].flatMap((token) => {
      const hours = token.feed.updatedAt != null ? staleFeedHours(token.feed.updatedAt, blockTime) : null
      return hours != null ? [`the ${token.symbol} / USD feed is ${hours} h old`] : []
    })
    if (stale.length > 0) {
      reports.push({ pool: state.id, market: state.market, venue: state.venue, pair: pairName(state), status: "skipped", reason: stale.join("; ") })
      continue
    }
    const target = feedSqrtPriceX96(state.token0.feed, state.token1.feed, state.token0.decimals, state.token1.decimals)
    const gap = priceGapBps(state.sqrtPrice, target)
    const feedPrice = priceOfState(state, target)
    if (Math.abs(gap) <= settings.toleranceBps) {
      reports.push({ pool: state.id, market: state.market, venue: state.venue, pair: pairName(state), feedPrice, priceBefore: priceOfState(state, state.sqrtPrice), gapBeforeBps: round(gap), status: "in-band" })
    } else {
      pending.push({ listed: entry.listed, state, target, gap, feedPrice })
    }
  }
  // The widest gaps first, so a run that ends early has fixed the worst pools.
  pending.sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap))
  let spentUsd = 0
  let stopped: string | null = null
  // A dry run sends nothing, so it counts what its earlier plans already sold and bought.
  const planned = new Map<string, bigint>()
  const lane = !settings.dryRun && pending.length > 0 ? settings.lane : undefined
  let held = false
  // A swap sent and not yet in a block keeps the lane: once its lease runs out, a grant worker follows that swap first.
  let inFlight = false
  if (lane) {
    try {
      await lane.hold()
      held = true
    } catch (error) {
      stopped = messageOf(error)
    }
  }
  try {
    for (const { listed: entry, state, target, gap, feedPrice } of pending) {
      const head = { pool: state.id, market: state.market, venue: state.venue, pair: pairName(state), feedPrice, priceBefore: priceOfState(state, state.sqrtPrice), gapBeforeBps: round(gap) }
      if (!stopped && now() - startedAt > settings.sendForMs) stopped = "the run's time is up: run again"
      if (stopped) {
        reports.push({ ...head, status: "not-reached", reason: stopped })
        continue
      }
      try {
        const stock = new Map<string, bigint>()
        const onChain = new Map<string, bigint>()
        for (const token of [state.token0, state.token1]) {
          const balance = await tokenBalance(rpc, token.address, wallet)
          const held = balance + (planned.get(token.address) ?? 0n)
          onChain.set(token.address, balance)
          stock.set(token.address, held > 0n ? held : 0n)
        }
        const plan = planSwap(state, target, (token) => stock.get(token.address) ?? 0n, Math.max(0, Math.min(settings.maxUsdPerPool, settings.maxUsdTotal - spentUsd)))
        if (plan.swap.amountIn === 0n) {
          reports.push({ ...head, status: "skipped", reason: spentUsd >= settings.maxUsdTotal ? "the run's total is used up" : `the faucet wallet holds no ${plan.sell.symbol} to sell` })
          continue
        }
        const minimum = minOut(plan.swap.amountOut, settings.slippageBps)
        const swap = {
          sell: plan.sell.symbol,
          amountIn: units(plan.swap.amountIn, plan.sell.decimals),
          buy: plan.buy.symbol,
          expectedOut: units(plan.swap.amountOut, plan.buy.decimals),
          minOut: units(minimum, plan.buy.decimals),
          usd: round(plan.usd),
          capped: plan.swap.amountIn < plan.ideal.amountIn,
          expectedGapAfterBps: round(priceGapBps(plan.swap.sqrtAfter, target)),
        }
        const calls = await swapCalls(rpc, m, state, plan, wallet, minimum, deadline)
        if (settings.dryRun) {
          // The batch is simulated as the faucet wallet would send it: a swap that would revert says so now. One that
          // sells what an earlier planned swap buys cannot be: the chain does not hold that stock yet.
          const ahead = plan.swap.amountIn > (onChain.get(plan.sell.address) ?? 0n)
          if (!ahead) await wallets.estimate(0, calls)
          spentUsd += plan.usd
          planned.set(plan.sell.address, (planned.get(plan.sell.address) ?? 0n) - plan.swap.amountIn)
          planned.set(plan.buy.address, (planned.get(plan.buy.address) ?? 0n) + plan.swap.amountOut)
          reports.push({ ...head, status: "planned", swap, ...(ahead ? { reason: `sells ${plan.sell.symbol} an earlier swap buys: not simulated` } : {}) })
          continue
        }
        // The lane's lease runs out on its own: it is taken again before every send.
        if (lane) await lane.hold().catch((error: unknown) => Promise.reject(new LaneBusy(messageOf(error))))
        const sent = await send(rpc, wallets, calls, settings)
        spentUsd += plan.usd
        const after = await readPool(rpc, m, entry).catch(() => null)
        reports.push({
          ...head,
          status: sent.status === "success" ? "swapped" : "failed",
          swap,
          txHash: sent.hash,
          ...(after ? { priceAfter: priceOfState(after, after.sqrtPrice), gapAfterBps: round(priceGapBps(after.sqrtPrice, target)) } : {}),
          ...(sent.status === "reverted" ? { reason: "the swap reverted" } : sent.status === null ? { reason: "sent, not in a block yet" } : {}),
        })
        // One transaction in flight at a time: a swap still waiting for its block ends the run.
        if (sent.status === null) {
          inFlight = true
          stopped = "the last swap is not in a block yet: run again in a minute"
        }
      } catch (error) {
        reports.push({ ...head, status: "failed", reason: messageOf(error), ...(error instanceof SentUnsettled ? { txHash: error.hash } : {}) })
        // Without the lane no more sends: a grant may be on the faucet wallet's nonce.
        if (error instanceof LaneBusy) stopped = error.message
        // A send the lane recorded but no receipt settled: the lane is kept, so its record is never cleared.
        if (error instanceof SentUnsettled) {
          inFlight = true
          stopped = "the last swap may still be in flight: run again in a minute"
        }
      }
    }
  } finally {
    if (lane && held && !inFlight) await lane.release().catch(() => undefined)
  }
  return { chainId: options.chainId, wallet, dryRun: settings.dryRun, toleranceBps: settings.toleranceBps, pools: reports }
}

/** The faucet wallet's lane could not be held: a grant may be on its nonce. */
class LaneBusy extends Error {}

/** A send recorded on the lane whose broadcast or receipt read failed: it may still land. */
class SentUnsettled extends Error {
  constructor(
    readonly hash: Hex,
    message: string,
  ) {
    super(message)
  }
}
