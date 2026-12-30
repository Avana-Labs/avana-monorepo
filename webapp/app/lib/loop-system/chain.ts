import type { SendFollower } from "@/app/lib/routers/held-send"
import { RISKY_HEALTH_FACTOR } from "@/app/lib/health/health-factor-bands"
import { avanaBorrowRouterAbi, lpVaultAbi } from "@avana/protocol/abis"
import {
  decodeFunctionResult,
  encodeAbiParameters,
  encodeFunctionData,
  isAddress,
  keccak256,
  maxUint256,
  parseAbi,
  parseEventLogs,
  toHex,
  zeroAddress,
  type Address,
  type Hex,
  type Log,
} from "viem"
import { readAccountData, readDebt, readPledgedPositions } from "@/app/lib/borrow-system/current-account"
import { adapterFor, type ChainBorrowRefs, type ChainMarketRef } from "@/app/lib/borrow-system/chain-refs"
import type { ChainBorrowAccountRef, ChainDebtReserveRef } from "@/app/lib/borrow-system/chain-positions"
import { isRefusal } from "@/app/lib/chain/shared-reads"
import { isUserRejection } from "@/app/lib/routers/user-rejection"
import { V4_POOL_KEYS, V4_QUOTER_ABI } from "./v4-quoter"
import { frontendFeeAmount, frontendFeeRules, type FeeRules } from "@/app/lib/fees/front-end-fee"
import { recordSentHashes, recordSubmittedIntent, type IntentRecorder } from "@/app/lib/intents/record-intent"
import { buildPull, NO_PULL, planPullSteps, planRouterPull, type RouterChain, type RouterPull, type RouterWallet } from "@/app/lib/routers/pull"
import { TRANSACTION_STEP, walletWindows, type WalletStep } from "@/app/lib/routers/wallet-steps"
import { tokensReceived } from "@/app/lib/routers/token-transfers"
import { PLEDGE_REVERTED, sendMessageOf } from "@/app/lib/routers/send-messages"
import type { TokenFigure } from "@/app/lib/action-system/wallet-flow"
import { routerAddresses, routersMissing, type RouterAddresses } from "@/app/lib/routers/router-addresses"
import { feeNeededMessage, walletBalance } from "@/app/lib/routers/fee-balance"
import { REVERT_REASONS, revertKind, revertReason } from "@/app/lib/routers/revert-reason"
import { RouterCallRejectedError, sendRouterCall } from "@/app/lib/routers/send"
import { approveCall } from "@/app/lib/routers/pull"
import { lpVaultNftPermit, NO_NFT_PERMIT, planLpVaultNftPermit } from "@/app/lib/routers/permits"
import type { BatchKind, CallMode } from "@/app/lib/routers/atomic-batch"
import type { PledgeableLp } from "@/app/lib/borrow-system/chain-refs"
import { borrowRouterLegs, encodeBorrowRouterCall, lpValueFee, type BorrowRouterCall } from "@/app/lib/borrow-system/current-actions"
import { AAVE_V3_POOL_PREMIUM_ABI, LOOP_EXECUTOR_ABI, LOOP_HOOK_ABI, POOL_MANAGER_EXTSLOAD_ABI } from "./abi"
import type {
  LoopFeeLeg,
  LoopExecutionTotals,
  LoopIntent,
  LoopMetricsSnapshot,
  LoopReviewedCall,
  LoopTransactionPreview,
  LoopTransactionResult,
} from "./contracts"
import {
  LOOP_DEFAULT_FLASH_PREMIUM_BPS,
  LOOP_DEFAULT_SLIPPAGE_BPS,
  LOOP_QUOTE_TTL_SECONDS,
  sqrtPriceLimit,
  looseLoopLimits,
  looseUnwindParams,
  quoteLoop,
  quoteUnwind,
  tightenLoopQuote,
  tightenUnwindParams,
  type LoopLimits,
  type LoopPoolInput,
  type LoopPositionInput,
  type LoopPricesInput,
  type LoopRouteLeg,
  type LoopStep,
  type LoopUnwindParams,
  type RoutedPricing,
} from "./quote"
import { loopNetApy } from "./read-model"
import type { LoopMarket, LoopPosition } from "./types"
import { loopMarketForBand } from "./data"

/** What the Loop executor reads and sends on a market's chain: a router call's chain. */
export type LoopChain = RouterChain

/** The connected wallet: one signature for the fee's pull at most, and the one transaction to the borrow router. */
export type LoopWallet = RouterWallet

export type LoopExecutionDeps = {
  refs(wallet: string): ChainBorrowRefs | null
  chain(chainId: number): LoopChain | null
  /** With `calls`, the wallet sends setup as calls (atomic-batch.ts): a Loop open that pledges its NFT asks for them. */
  wallet(chainId: number, options?: { calls?: BatchKind; follower?: SendFollower }): Promise<LoopWallet | null>
  /** How the connected wallet takes an action's calls (`walletCallMode`), for a Loop open's review. */
  callMode?(chainId: number): Promise<CallMode | null>
  market(slug: string): LoopMarket | null
  /** `pledgedMarket`: the market a Loop open pledged its NFT in, so its new account is read before the index has it. */
  onConfirmed?(pledgedMarket?: ChainMarketRef, wallet?: string): void
  now?: () => number
  slippageBps?: number
  /** Reports each sent transaction to Convex; defaults to `recordSubmittedIntent`. */
  recordIntent?: IntentRecorder
  /** The chain's routers (and V4Quoter); defaults to the manifest's, as Convex serves them. */
  routers?(chainId: number): RouterAddresses | null
  /** The Permit2 nonce of a signature (random by default). */
  permit2Nonce?: () => bigint
  /** The wallet's unpledged LP NFTs a market accepts: Loop pledges one and loops it in the same batch. */
  lps?(wallet: string): readonly PledgeableLp[]
  /** The front-end fee rules (the app's by default). */
  feeRules?: FeeRules
}

/** The button's reason when a node cannot simulate the pledge and the loop together (no `eth_simulateV1`). */
export const LOOP_PLEDGE_FIRST = "Pledge first"

/** A pledge sent ahead of the loop in the same batch: the router call the Borrow Pledge sends for this NFT. */
export type LoopPledge = {
  adapter: Address
  lp: PledgeableLp
  call: Extract<BorrowRouterCall, { kind: "pledge" }>
  /** The pledge's fee as the review reads it: "1.58 USDC". */
  fee?: TokenFigure
}

/** Seconds before the deadline a reviewed call is still sent; later, it is treated as expired. */
export const LOOP_SEND_MARGIN_SECONDS = 15
const POOLS_SLOT = 6n
const VALUE_TO_USD6 = 10n ** 20n
const RAY = 10n ** 27n
const V4_INTEGRATION_ABI = parseAbi([
  "function POOL_MANAGER() view returns (address)",
  "function poolKey(bytes32 poolId) view returns ((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) key)",
])
/** Hops one routed leg is searched over (the executor allows up to `MAX_HOPS`, three). */
const ROUTE_MAX_HOPS = 2

export class LoopQuoteError extends Error {}
/** The reviewed call can no longer be sent as reviewed. */
export class LoopQuoteExpiredError extends Error {
  constructor() {
    super("Quote expired")
  }
}

const usd6 = (value: bigint) => Number(value) / 1e6
const priceOf = (priceUsd8: string | null | undefined) => (priceUsd8 ? Number(priceUsd8) / 1e8 : 0)
const lower = (value: string) => value.toLowerCase()

export function loopPositionId(chainId: number, marketId: string, positionKey: string) {
  return `loop:${chainId}:${marketId}:${lower(positionKey)}`
}

export function parseLoopPositionId(id: string) {
  const m = /^loop:(\d+):(\d+):(0x[0-9a-f]{64})$/i.exec(id)
  return m ? { chainId: Number(m[1]), marketId: m[2]!, positionKey: m[3] as Hex } : null
}

/** The v4 pool's sqrt price and tick through the PoolManager's `extsload` (StateLibrary's slot0 layout). */
export async function readV4Slot0(chain: Pick<LoopChain, "readContract">, poolManager: Address, poolId: Hex) {
  const slot = keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "uint256" }], [poolId, POOLS_SLOT]))
  const word = BigInt(
    (await chain.readContract({
      address: poolManager,
      abi: POOL_MANAGER_EXTSLOAD_ABI,
      functionName: "extsload",
      args: [slot],
    })) as Hex,
  )
  const sqrtPriceX96 = word & ((1n << 160n) - 1n)
  const rawTick = Number((word >> 160n) & 0xffffffn)
  return { sqrtPriceX96, tick: rawTick >= 0x800000 ? rawTick - 0x1000000 : rawTick }
}

/** The v4 pool's in-range liquidity through `extsload` (StateLibrary's liquidity slot, 3 after slot0). */
export async function readV4Liquidity(chain: Pick<LoopChain, "readContract">, poolManager: Address, poolId: Hex) {
  const base = BigInt(keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "uint256" }], [poolId, POOLS_SLOT])))
  const word = BigInt(
    (await chain.readContract({
      address: poolManager,
      abi: POOL_MANAGER_EXTSLOAD_ABI,
      functionName: "extsload",
      args: [toHex(base + 3n, { size: 32 })],
    })) as Hex,
  )
  return word & ((1n << 128n) - 1n)
}

type MarketChainRefs = {
  account: ChainBorrowAccountRef
  reserve: ChainDebtReserveRef
  adapter: Address
  lpVault: Address
}

/** Whether an account, an LP or a market row is of `market`: its id on the same integration and chain. */
function sameMarket(
  row: { chainId: number; marketId: string; integrationId?: number },
  market: { chainId: number; marketId: string; integrationId: number },
) {
  return (
    row.chainId === market.chainId &&
    row.marketId === market.marketId &&
    (row.integrationId === undefined || row.integrationId === market.integrationId)
  )
}

function marketRefs(refs: ChainBorrowRefs, market: LoopMarket): MarketChainRefs | null {
  const refsNoAccount = marketRefsNoAccount(refs, market)
  return refsNoAccount?.account ? (refsNoAccount as MarketChainRefs) : null
}

/** The market's references with its account, or with none when the wallet has not pledged in the market yet. */
function marketRefsNoAccount(
  refs: ChainBorrowRefs,
  market: LoopMarket,
): (Omit<MarketChainRefs, "account"> & { account: ChainBorrowAccountRef | null }) | null {
  // Market ids repeat across integrations (Uniswap v3 and v4 each have a market 37), so an id alone names another
  // venue's Spoke, and the pledge's fee was then paid in a reserve this market's Spoke does not have.
  const account = refs.accounts.find((a) => sameMarket(a, market)) ?? null
  const spoke = account?.spoke ?? refs.markets?.find((m) => sameMarket(m, market))?.spoke
  if (!spoke) return null
  const reserve = refs.debtReserves.find(
    (r) =>
      r.chainId === market.chainId && lower(r.spoke) === lower(spoke) && r.reserveId === market.debt.reserveId,
  )
  const deployment = adapterFor(refs, { chainId: market.chainId, integrationId: market.integrationId })
  if (!reserve || !deployment) return null
  return { account, reserve, adapter: deployment.aaveAdapter as Address, lpVault: deployment.lpVault as Address }
}

type AccountRead = {
  collateralUsd: number
  debtUnits: bigint
  debtUsd: number
  /** All of the account's debt (every reserve), USD. */
  totalDebtUsd: number
  healthFactor: number | null
  /** Health weight: HF × debt / collateral, else the market's liquidation threshold. */
  healthWeight: number
  records: { key: Hex; liquidity: bigint; credit: bigint }[]
}

async function readAccount(chain: Pick<LoopChain, "readContract">, refs: MarketChainRefs, market: LoopMarket): Promise<AccountRead> {
  const [data, debtUnits, records] = await Promise.all([
    readAccountData(chain, refs.account),
    readDebt(chain, refs.account, refs.reserve.reserveId),
    readPledgedPositions(chain, refs.lpVault, refs.account),
  ])
  const collateralUsd = usd6(data.totalCollateralValue / VALUE_TO_USD6)
  const totalDebtUsd = usd6(data.totalDebtValueRay / (VALUE_TO_USD6 * RAY))
  const debtUsd = (Number(debtUnits) / 10 ** refs.reserve.decimals) * priceOf(refs.reserve.priceUsd8)
  const healthFactor = data.healthFactor === maxUint256 || totalDebtUsd <= 0 ? null : Number(data.healthFactor) / 1e18
  const healthWeight =
    healthFactor != null && collateralUsd > 0
      ? (healthFactor * totalDebtUsd) / collateralUsd
      : (market.liquidationThreshold ?? market.collateralFactor)
  return {
    collateralUsd,
    debtUnits,
    debtUsd,
    totalDebtUsd,
    healthFactor,
    healthWeight,
    records: records.map(({ key, record }) => ({ key, liquidity: record.liquidity, credit: record.credit })),
  }
}

/** What the pages' Loop reads need: contract reads only, so they can share one block's answers. */
export type LoopReadDeps = Pick<LoopExecutionDeps, "refs" | "lps"> & {
  chain(chainId: number): Pick<LoopChain, "readContract"> | null
}

/**
 * The wallet's pledged NFTs in the Loop markets, with the account figures each one's quote starts from. The chain alone
 * decides what is pledged: the index follows finalized blocks, about 15 minutes behind, so an LP removed and looped
 * again still read as released there and its open loop was hidden. Rejects when the network fails a read, so
 * the caller keeps the positions it has; a market whose contract refuses the read is left out.
 */
export async function readLoopPositions(
  deps: LoopReadDeps,
  wallet: string,
  markets: readonly LoopMarket[],
): Promise<LoopPosition[]> {
  const refs = deps.refs(wallet)
  if (!refs) return []
  // A position belongs to the LP market; its Loop markets (one per debt token) share it.
  const byPool = new Map<string, LoopMarket[]>()
  for (const market of markets) byPool.set(market.poolSlug, [...(byPool.get(market.poolSlug) ?? []), market])
  // Each band (Avana market) of a pool has its own account: the wallet's NFTs in the pool are read across bands.
  const bandGroups = [...byPool.values()].flatMap((group) =>
    group[0]!.bands.map((band) =>
      group.flatMap((entry) => {
        const inBand = loopMarketForBand(entry, band.marketId)
        return inBand ? [inBand] : []
      }),
    ),
  )
  const out = await Promise.all(
    bandGroups.map(async (group) => {
      const market = group[0]
      if (!market) return []
      const chainRefs = marketRefs(refs, market)
      const chain = deps.chain(market.chainId)
      if (!chainRefs || !chain) return []
      try {
        const [account, debts] = await Promise.all([
          readAccount(chain, chainRefs, market),
          Promise.all(
            group.map(async (entry) => {
              const entryRefs = marketRefs(refs, entry)
              const units = entryRefs ? await readDebt(chain, entryRefs.account, entry.debt.reserveId) : 0n
              return { reserveId: entry.debt.reserveId, units }
            }),
          ),
        ])
        const totalCredit = account.records.reduce((sum, r) => sum + r.credit, 0n)
        const leverage =
          account.collateralUsd > account.totalDebtUsd
            ? account.collateralUsd / (account.collateralUsd - account.totalDebtUsd)
            : account.collateralUsd > 0
              ? Number.POSITIVE_INFINITY
              : 1
        return await Promise.all(
          account.records
            .filter((r) => r.liquidity > 0n)
            .map(async (record): Promise<LoopPosition | null> => {
              const [pool, tickLower, tickUpper, liquidity] = (await chain.readContract({
                address: chainRefs.lpVault,
                abi: lpVaultAbi,
                functionName: "positionInfo",
                args: [record.key],
              })) as readonly [Hex, number, number, bigint]
              if (lower(pool) !== lower(market.poolId)) return null
              const share = totalCredit > 0n ? Number(record.credit) / Number(totalCredit) : 1
              return {
                id: loopPositionId(market.chainId, market.marketId, record.key),
                marketSlug: market.poolSlug,
                chainId: market.chainId,
                marketId: market.marketId,
                positionKey: record.key,
                tickLower: Number(tickLower),
                tickUpper: Number(tickUpper),
                liquidity,
                collateralValueUsd: account.collateralUsd * share,
                // The account's debt is shared by its NFTs in the market: each carries its credit's share.
                debtValueUsd: account.totalDebtUsd * share,
                healthFactor: account.healthFactor,
                collateralFactor: market.collateralFactor,
                leverage,
                debtReserveIds: debts.filter((debt) => debt.units > 0n).map((debt) => debt.reserveId),
                sharesAccount: account.records.filter((r) => r.liquidity > 0n).length > 1,
              }
            }),
        ).then((rows) => rows.filter((row): row is LoopPosition => row !== null))
      } catch (error) {
        if (isRefusal(error)) return []
        throw error
      }
    }),
  )
  const pledged = out.flat()
  return [...pledged, ...unpledgedLoopPositions(deps, wallet, markets, pledged)]
}

/** The wallet's unpledged LP NFTs in a Loop pool's bands, as positions at 1x: the loop pledges them first. */
function unpledgedLoopPositions(
  deps: Pick<LoopExecutionDeps, "lps">,
  wallet: string,
  markets: readonly LoopMarket[],
  pledged: readonly LoopPosition[],
): LoopPosition[] {
  const seen = new Set(pledged.map((p) => p.id))
  return (deps.lps?.(wallet) ?? []).flatMap((lp): LoopPosition[] => {
    const market = markets.find((m) => m.chainId === lp.chainId && m.integrationId === lp.integrationId && m.bands.some((band) => band.marketId === lp.marketId))
    const id = loopPositionId(lp.chainId, lp.marketId, lp.positionKey)
    if (!market || seen.has(id) || lp.valueUsd6 <= 0n) return []
    seen.add(id)
    return [
      {
        id,
        marketSlug: market.poolSlug,
        chainId: lp.chainId,
        marketId: lp.marketId,
        positionKey: lp.positionKey,
        tickLower: 0,
        tickUpper: 0,
        liquidity: 0n,
        collateralValueUsd: Number(lp.valueUsd6) / 1e6,
        debtValueUsd: 0,
        healthFactor: null,
        collateralFactor: market.collateralFactor,
        leverage: 1,
        debtReserveIds: [],
        sharesAccount: false,
        unpledged: true,
      },
    ]
  })
}

/** One hop of a v4 path (`PathKey`), as the v4 router and the V4Quoter take it. */
export type LoopPathKey = { intermediateCurrency: Address; fee: number; tickSpacing: number; hooks: Address; hookData: Hex }

/** A routed leg's path and its quoted rate (output units per input unit at the probe). */
export type LoopLegRoute = { path: LoopPathKey[]; rate: number }

/** How a routed (GHO) loop or unwind reaches both pool tokens: token0's leg's route, then token1's. */
export type LoopRouting = {
  routes: readonly [LoopLegRoute, LoopLegRoute]
  /** The Loop pool's price the legs' price limits are set from. */
  sqrtPriceX96: bigint
  /** The price limits' room: the slippage, once per step the quote takes. */
  limitBps: number
}

/** `ILoopExecutor.Leg`, as the router ABI takes it. */
type AbiLeg = { amountIn: bigint; minOut: bigint; sqrtPriceLimitX96: bigint; path: LoopPathKey[] }
const NO_LEG: AbiLeg = { amountIn: 0n, minOut: 0n, sqrtPriceLimitX96: 0n, path: [] }

/**
 * A loop, deleverage or close as the borrow router call that sends it, without its fee and pull: the router function
 * and its first arguments (the adapter, the `LoopTarget`, the steps and limits or the unwind), ABI-shaped.
 */
export type LoopRouterCall =
  | { functionName: "loop"; args: readonly [Address, LoopTarget, readonly unknown[], LoopLimits] }
  | { functionName: "deleverage" | "close"; args: readonly [Address, LoopTarget, Record<string, unknown>] }

/** `IAvanaBorrowRouter.LoopTarget`: the position, hook, market and debt reserve the adapter checks. */
export type LoopTarget = { positionKey: Hex; hook: Address; marketId: bigint; reserveId: bigint }

/**
 * A routed leg as the executor takes it: a loop's leg spends its `amountIn` of the debt; an unwind's leg spends all of
 * its token removed (`amountIn` zero). Its price limit bounds the Loop pool in the direction the leg moves it (up when
 * it buys token0 or sells token1). A leg that does not swap is all zeros with an empty path.
 */
function abiLeg(leg: LoopRouteLeg, unwind: boolean, routing: LoopRouting): AbiLeg {
  const swaps = unwind ? leg.minAmountOut > 0n : leg.amountIn > 0n
  if (!swaps) return NO_LEG
  // Buying token0 or selling token1 raises the Loop pool's price: zeroForOne is false.
  const zeroForOne = unwind ? leg.token === 0 : leg.token === 1
  return {
    amountIn: unwind ? 0n : leg.amountIn,
    minOut: leg.minAmountOut > 0n ? leg.minAmountOut : 1n,
    sqrtPriceLimitX96: sqrtPriceLimit(routing.sqrtPriceX96, zeroForOne, routing.limitBps),
    path: routing.routes[leg.token].path,
  }
}

/**
 * The one place a Loop's router arguments are built: each step's (or the unwind's) fields, and for a routed debt (GHO)
 * its two legs with their paths and price limits. A debt that is one of the pool's tokens (Smart Loops) has no legs.
 */
export function loopRouterCall(
  kind: "loop" | "deleverage" | "close",
  adapter: Address,
  target: LoopTarget,
  plan: { steps: readonly LoopStep[]; limits: LoopLimits } | { params: LoopUnwindParams },
  routing: LoopRouting | null,
): LoopRouterCall {
  const legsOf = (legs: readonly [LoopRouteLeg, LoopRouteLeg] | undefined, unwind: boolean) =>
    legs && routing ? [abiLeg(legs[0], unwind, routing), abiLeg(legs[1], unwind, routing)] : []
  if (kind === "loop") {
    if (!("steps" in plan)) throw new Error("A loop takes steps.")
    const steps = plan.steps.map((step) => ({
      borrowAmount: step.borrowAmount,
      swapAmount: step.swapAmount,
      minSwapOut: step.swapAmount > 0n ? step.minSwapOut : 0n,
      sqrtPriceLimitX96: step.swapAmount > 0n ? step.sqrtPriceLimitX96 : 0n,
      minLiquidityAdded: step.minLiquidityAdded,
      legs: legsOf(step.legs, false),
    }))
    return { functionName: "loop", args: [adapter, target, steps, plan.limits] }
  }
  if (!("params" in plan)) throw new Error("An unwind takes its parameters.")
  const { legs, ...params } = plan.params
  return { functionName: kind, args: [adapter, target, { ...params, legs: legsOf(legs, true) }] }
}

/** The calldata of a reviewed Loop call with its fee and pull. */
export function encodeLoopRouterCall(call: LoopRouterCall, fee: bigint, pull: RouterPull): Hex {
  return encodeFunctionData({
    abi: avanaBorrowRouterAbi,
    functionName: call.functionName,
    args: [...call.args, fee, pull] as never,
  })
}

type HopKey = Omit<LoopPathKey, "intermediateCurrency">

/**
 * The best path from `from` to `to` for `amountIn`, by the V4Quoter: direct, or through one connector (a debt asset of
 * the Spoke or a pool token), over hookless pools and the Loop pool itself. Null when no candidate quotes.
 */
async function bestPath(
  chain: Pick<LoopChain, "readContract">,
  quoter: Address,
  from: Address,
  to: Address,
  connectors: readonly Address[],
  loopPool: (HopKey & { currency0: Address; currency1: Address }) | null,
  amountIn: bigint,
): Promise<{ path: LoopPathKey[]; amountOut: bigint } | null> {
  const hops = (a: Address, b: Address): HopKey[] => {
    const hookless = V4_POOL_KEYS.map((key) => ({ fee: key.fee, tickSpacing: key.tickSpacing, hooks: zeroAddress, hookData: "0x" as Hex }))
    const pair = new Set([lower(a), lower(b)])
    const viaLoop =
      loopPool && pair.has(lower(loopPool.currency0)) && pair.has(lower(loopPool.currency1))
        ? [{ fee: loopPool.fee, tickSpacing: loopPool.tickSpacing, hooks: loopPool.hooks, hookData: "0x" as Hex }]
        : []
    return [...viaLoop, ...hookless]
  }
  const candidates: LoopPathKey[][] = hops(from, to).map((hop) => [{ ...hop, intermediateCurrency: to }])
  if (ROUTE_MAX_HOPS >= 2) {
    for (const connector of connectors) {
      if (lower(connector) === lower(from) || lower(connector) === lower(to)) continue
      for (const first of hops(from, connector))
        for (const second of hops(connector, to))
          candidates.push([
            { ...first, intermediateCurrency: connector },
            { ...second, intermediateCurrency: to },
          ])
    }
  }
  const quotes = await Promise.all(
    candidates.map(async (path) => {
      try {
        const [amountOut] = (await chain.readContract({
          address: quoter,
          abi: V4_QUOTER_ABI,
          functionName: "quoteExactInput",
          args: [{ exactCurrency: from, path, exactAmount: amountIn }],
        })) as readonly [bigint, bigint]
        return amountOut > 0n ? { path, amountOut } : null
      } catch {
        return null
      }
    }),
  )
  return quotes.reduce<{ path: LoopPathKey[]; amountOut: bigint } | null>(
    (best, quote) => (quote && (!best || quote.amountOut > best.amountOut) ? quote : best),
    null,
  )
}

/** Shown when a GHO Loop finds no route into (or out of) one of the pool's tokens. */
export const LOOP_NO_ROUTE = "No route for GHO into this pool's tokens is available right now. Try again shortly."

/**
 * The routes of a routed (GHO) loop or unwind: token0's and token1's leg, each the best V4Quoter path for a probe of
 * about a tenth of the position's value, and the pricing the quote plans with (the worse route's cost).
 */
async function readRouting(
  ctx: QuoteContext,
  direction: "in" | "out",
): Promise<{ routes: readonly [LoopLegRoute, LoopLegRoute]; pricing: RoutedPricing }> {
  const routed = ctx.routed
  if (!routed) throw new LoopQuoteError(LOOP_NO_ROUTE)
  const { market } = ctx
  const debt = market.debt.address
  const probeUsd = Math.min(100_000, Math.max(100, ctx.position.collateralValueUsd / 10))
  const unitsOf = (usd: number, token: { usd: number; decimals: number }) =>
    BigInt(Math.max(1, Math.floor((usd / token.usd) * 10 ** Math.min(token.decimals, 15)))) * 10n ** BigInt(Math.max(0, token.decimals - 15))
  const debtToken = { usd: ctx.prices.debtUsd, decimals: market.debt.decimals }
  const tokens = [market.token0.address, market.token1.address] as const
  const legs = await Promise.all(
    ([0, 1] as const).map(async (i) => {
      const token = i === 0 ? routed.token0 : routed.token1
      const [from, to, fromToken, toToken] =
        direction === "in" ? [debt, tokens[i], debtToken, token] : [tokens[i], debt, token, debtToken]
      const amountIn = unitsOf(probeUsd, fromToken)
      const best = await bestPath(ctx.chain, routed.quoter, from, to, routed.connectors, routed.loopPool, amountIn)
      if (!best) throw new LoopQuoteError(LOOP_NO_ROUTE)
      const inUsd = (Number(amountIn) / 10 ** fromToken.decimals) * fromToken.usd
      const outUsd = (Number(best.amountOut) / 10 ** toToken.decimals) * toToken.usd
      const costBps = inUsd > 0 ? Math.max(0, Math.round((1 - outUsd / inUsd) * 10_000)) : 0
      return { route: { path: best.path, rate: Number(best.amountOut) / Number(amountIn) }, costBps }
    }),
  )
  return {
    routes: [legs[0]!.route, legs[1]!.route],
    pricing: { token0: routed.token0, token1: routed.token1, routeCostBps: Math.max(legs[0]!.costBps, legs[1]!.costBps) },
  }
}

/** The pricing and route inputs of a routed (GHO) debt: both tokens' prices, the V4Quoter, connectors, the Loop pool. */
type RoutedContext = {
  token0: { usd: number; decimals: number }
  token1: { usd: number; decimals: number }
  quoter: Address
  connectors: Address[]
  loopPool: (HopKey & { currency0: Address; currency1: Address }) | null
}

type QuoteContext = {
  market: LoopMarket
  chain: LoopChain
  /** The borrow router the loop is sent to. */
  router: Address
  /** A routed debt (GHO): what its legs are routed and priced with; null for a debt that is a pool token. */
  routed: RoutedContext | null
  refs: MarketChainRefs
  position: LoopPositionInput
  pool: LoopPoolInput
  prices: LoopPricesInput
  otherSymbol: string
  creditPerLiquidity: number
  /** Credit of the account's other NFTs in the market (USD). */
  otherCollateralUsd: number
  /** The pledge the batch sends ahead of the loop, for an NFT still in the wallet; null when it is pledged. */
  pledge: LoopPledge | null
  accountDebtUsd: number
  deadline: number
  account: Address
}

async function readQuoteContext(deps: LoopExecutionDeps, intent: LoopIntent): Promise<QuoteContext> {
  const poolMarket = deps.market(intent.marketSlug)
  if (!poolMarket) throw new LoopQuoteError("This Leverage market is not available.")
  // The quote runs in the band market the NFT was routed to at pledge (RiskModule.routeOf), never one the LP picks.
  const parsed = parseLoopPositionId(intent.positionId)
  const market = parsed ? loopMarketForBand(poolMarket, parsed.marketId) : null
  if (!parsed || !market) throw new LoopQuoteError("Choose a pledged position in this market.")
  if (market.status !== "active" && intent.actionType === "loop")
    throw new LoopQuoteError("This market is paused for new positions.")
  const refs = deps.refs(intent.walletId)
  // An LP NFT still in the wallet is pledged by the same batch as the loop: the quote runs as if pledged.
  const walletLp =
    deps.lps?.(intent.walletId).find(
      (lp) => sameMarket(lp, market) && lower(lp.positionKey) === lower(parsed.positionKey),
    ) ?? null
  const chainRefs = refs ? marketRefsNoAccount(refs, market) : null
  const chain = deps.chain(market.chainId)
  if (!refs) throw new LoopQuoteError("Your accounts are still loading.")
  if (!chainRefs || !chain || (!chainRefs.account && !walletLp))
    throw new LoopQuoteError("Pledge a Uniswap v4 position in this market first.")
  const routers = (deps.routers ?? routerAddresses)(market.chainId)
  if (!routers) throw new LoopQuoteError(routersMissing())

  // A routed debt (GHO) is neither pool token: its legs buy both, so the quote's "other" token is token0 for display.
  const debtRouted = Boolean(market.debtRouted)
  const debtIsToken0 = !debtRouted && lower(market.token0.address) === lower(market.debt.address)
  const other = debtIsToken0 ? market.token1 : market.token0
  const poolManagerPromise = chain.readContract({
    address: chainRefs.lpVault,
    abi: V4_INTEGRATION_ABI,
    functionName: "POOL_MANAGER",
  }) as Promise<Address>
  const [account, info, poolManager, latest] = await Promise.all([
    chainRefs.account ? readAccount(chain, chainRefs as MarketChainRefs, market) : Promise.resolve(EMPTY_ACCOUNT),
    chain.readContract({
      address: chainRefs.lpVault,
      abi: lpVaultAbi,
      functionName: "positionInfo",
      args: [parsed.positionKey],
    }) as Promise<readonly [Hex, number, number, bigint]>,
    poolManagerPromise,
    chain.latestBlockTimestamp(),
  ])
  const [poolId, tickLower, tickUpper, liquidity] = info
  if (lower(poolId) !== lower(market.poolId)) throw new LoopQuoteError("This position is not in this market's pool.")
  const record = account.records.find((r) => lower(r.key) === lower(parsed.positionKey))
  if (!record && !walletLp) throw new LoopQuoteError("This position is not pledged in this market.")
  let pledge: LoopPledge | null = null
  let value: number
  let share: number
  if (record) {
    const totalCredit = account.records.reduce((sum, r) => sum + r.credit, 0n)
    share = totalCredit > 0n ? Number(record.credit) / Number(totalCredit) : 1
    value = account.collateralUsd * share
  } else {
    // Pledged by this batch: its LP value joins the account's collateral and carries its share of the account's debt.
    const lp = walletLp!
    value = Number(lp.valueUsd6) / 1e6
    share = account.collateralUsd + value > 0 ? value / (account.collateralUsd + value) : 1
    const reserves = refs.debtReserves.filter((r) => r.chainId === market.chainId && lower(r.spoke) === lower(chainRefs.reserve.spoke))
    const fee = lpValueFee(deps.feeRules ?? frontendFeeRules(), "pledge", lp.valueUsd6, reserves)
    const paidIn = reserves.find((r) => lower(r.asset) === lower(fee.feeToken))
    const paid = paidIn ? Number(fee.fee) / 10 ** paidIn.decimals : 0
    pledge = {
      adapter: chainRefs.adapter,
      lp,
      call: { kind: "pledge", positionKey: lp.positionKey, npm: lp.npm as Address, tokenId: lp.tokenId, lpVault: chainRefs.lpVault, ...fee },
      ...(paidIn && paid > 0
        ? {
            fee: {
              symbol: (paidIn.assetSlug.split("-").at(-1) ?? "").toUpperCase(),
              amount: paid,
              usd: paid * priceOf(paidIn.priceUsd8),
            },
          }
        : {}),
    }
  }
  const accountCollateralUsd = account.collateralUsd + (pledge ? value : 0)
  // The loop sells the debt token for the other token (debt token0 → zeroForOne); an unwind sells the other way.
  const swapZeroForOne = intent.actionType === "loop" ? debtIsToken0 : !debtIsToken0
  const [{ sqrtPriceX96 }, activeLiquidity, feePips] = await Promise.all([
    readV4Slot0(chain, poolManager, market.poolId),
    readV4Liquidity(chain, poolManager, market.poolId),
    chain.readContract({
      address: market.hook,
      abi: LOOP_HOOK_ABI,
      functionName: "quoteFee",
      args: [market.poolId, swapZeroForOne],
    }) as Promise<number>,
  ])
  const tokenUsd = (token: LoopMarket["token0"]) =>
    priceOf(refs.tokenPrices?.find((p) => p.chainId === market.chainId && lower(p.token) === lower(token.address))?.priceUsd8) ||
    token.priceUsd ||
    0
  const debtUsd = priceOf(chainRefs.reserve.priceUsd8) || market.debt.priceUsd || 0
  const otherUsd = tokenUsd(other)
  let routed: RoutedContext | null = null
  if (debtRouted) {
    if (!routers.v4Quoter) throw new LoopQuoteError(LOOP_NO_ROUTE)
    const key = (await chain
      .readContract({ address: chainRefs.lpVault, abi: V4_INTEGRATION_ABI, functionName: "poolKey", args: [market.poolId] })
      .catch(() => null)) as { currency0: Address; currency1: Address; fee: number; tickSpacing: number; hooks: Address } | null
    const connectors = [
      ...new Set(
        [market.token0.address, market.token1.address, ...refs.debtReserves.filter((r) => r.chainId === market.chainId).map((r) => r.asset)].map(lower),
      ),
    ] as Address[]
    routed = {
      token0: { usd: tokenUsd(market.token0), decimals: market.token0.decimals },
      token1: { usd: tokenUsd(market.token1), decimals: market.token1.decimals },
      quoter: routers.v4Quoter,
      connectors,
      loopPool:
        key && key.tickSpacing !== 0
          ? { currency0: key.currency0, currency1: key.currency1, fee: Number(key.fee), tickSpacing: Number(key.tickSpacing), hooks: key.hooks, hookData: "0x" }
          : null,
    }
  }
  return {
    market,
    chain,
    router: routers.borrowRouter,
    routed,
    refs: chainRefs as MarketChainRefs,
    position: {
      liquidity,
      tickLower: Number(tickLower),
      tickUpper: Number(tickUpper),
      collateralValueUsd: value,
      // The account's debt (every reserve) is shared by its NFTs: this one carries its credit's share, so the
      // position's leverage and health are the account's.
      debtValueUsd: account.totalDebtUsd * share,
      debtUnits: account.debtUnits,
      collateralFactor: account.records.length > 0 ? account.healthWeight : (market.liquidationThreshold ?? market.collateralFactor),
      borrowCollateralFactor: market.collateralFactor,
    },
    pool: {
      sqrtPriceX96,
      feePips: Number(feePips),
      debtIsToken0,
      activeLiquidity,
      debtDecimals: market.debt.decimals,
      otherDecimals: other.decimals,
    },
    prices: { debtUsd, otherUsd },
    otherSymbol: other.symbol,
    creditPerLiquidity: liquidity > 0n ? value / Number(liquidity) : 0,
    otherCollateralUsd: Math.max(0, accountCollateralUsd - value),
    accountDebtUsd: account.totalDebtUsd,
    deadline: Number(latest) + LOOP_QUOTE_TTL_SECONDS,
    account: intent.walletId as Address,
    pledge,
  }
}

const EMPTY_ACCOUNT: AccountRead = {
  collateralUsd: 0,
  debtUnits: 0n,
  debtUsd: 0,
  totalDebtUsd: 0,
  healthFactor: null,
  healthWeight: 0,
  records: [],
}

function snapshot(
  side: { collateralValueUsd: number; debtValueUsd: number; healthFactor: number | null },
  rates: { swapFeeApr: number; borrowApy: number },
): LoopMetricsSnapshot {
  const value = side.collateralValueUsd
  const debt = side.debtValueUsd
  const leverage = value > debt ? value / (value - debt) : value > 0 ? Number.POSITIVE_INFINITY : 1
  return {
    collateralValueUsd: value,
    debtValueUsd: debt,
    leverage,
    ltv: value > 0 ? debt / value : 0,
    healthFactor: side.healthFactor == null ? "infinity" : side.healthFactor,
    netApy: loopNetApy(rates.swapFeeApr, rates.borrowApy, Number.isFinite(leverage) ? leverage : 1),
  }
}

const hfFromWad = (wad: bigint) => (wad >= maxUint256 / 2n ? null : Number(wad) / 1e18)

function blockedPreview(intent: LoopIntent, market: LoopMarket | null, reason: string): LoopTransactionPreview {
  const empty: LoopMetricsSnapshot = {
    collateralValueUsd: 0,
    debtValueUsd: 0,
    leverage: 1,
    ltv: 0,
    healthFactor: "infinity",
    netApy: 0,
  }
  return {
    intent,
    allowed: false,
    warnings: [],
    validationErrors: [reason],
    riskLabel: "safe",
    before: empty,
    after: empty,
    stepCount: 0,
    collateralFactor: market?.collateralFactor ?? 0,
    amounts: { borrowedUsd: 0, repaidUsd: 0, liquidityValueChangeUsd: 0, returnedUsd: 0 },
    rates: { swapFeeApr: market?.swapFeeApr ?? 0, borrowApy: market?.debt.borrowApy ?? 0 },
    executionCostUsd: 0,
    otherSymbol: "",
    trade: null,
    platformFee: { action: intent.actionType, usd: 0 },
    reviewed: null,
  }
}

function riskLabel(hf: number | null, floor: number): LoopTransactionPreview["riskLabel"] {
  if (hf == null) return "safe"
  if (hf < floor) return "danger"
  return hf < RISKY_HEALTH_FACTOR ? "warning" : "safe"
}

/** The front-end fee leg of an action, on its basis in debt-token units; null without a rule or for a zero fee. */
function loopFeeLeg(action: string, basisUnits: bigint, ctx: QuoteContext): LoopFeeLeg | null {
  const priceUsd8 = BigInt(ctx.refs.reserve.priceUsd8 ?? "0")
  const amount = frontendFeeAmount(action, basisUnits, ctx.market.debt.decimals, frontendFeeRules(), priceUsd8)
  if (amount <= 0n) return null
  return {
    action,
    token: ctx.market.debt.address,
    amount,
    usd: (Number(amount) / 10 ** ctx.market.debt.decimals) * ctx.prices.debtUsd,
  }
}

/** The fees a Loop action pays: its own and, when the batch pledges the NFT first, the pledge's. */
function loopFees(ctx: QuoteContext, fee: LoopFeeLeg | null): TokenFigure[] {
  const { debt } = ctx.market
  return [
    ...(ctx.pledge?.fee ? [ctx.pledge.fee] : []),
    ...(fee ? [{ symbol: debt.symbol, amount: Number(fee.amount) / 10 ** debt.decimals, usd: fee.usd }] : []),
  ]
}

/** What a Loop action sends back to the wallet: the debt and pool tokens it did not use, dust under a cent left out. */
function loopReceives(
  ctx: QuoteContext,
  totals: { refundedDebt: bigint; refundedOther: bigint; routedRefunded?: readonly [bigint, bigint] },
): TokenFigure[] {
  const { debt, token0, token1 } = ctx.market
  const other = token0.symbol === ctx.otherSymbol ? token0 : token1
  const figure = (token: { symbol: string; decimals: number }, units: bigint, priceUsd: number): TokenFigure => {
    const amount = Number(units) / 10 ** token.decimals
    return { symbol: token.symbol, amount, usd: amount * priceUsd }
  }
  return [
    figure(debt, totals.refundedDebt, ctx.prices.debtUsd),
    figure(other, totals.refundedOther, ctx.prices.otherUsd),
    ...(ctx.routed && totals.routedRefunded
      ? [
          figure(token0, totals.routedRefunded[0], token0.priceUsd ?? ctx.prices.otherUsd),
          figure(token1, totals.routedRefunded[1], token1.priceUsd ?? ctx.prices.otherUsd),
        ]
      : []),
  ].filter((entry) => entry.usd >= 0.01)
}

/**
 * What the wallet is missing for the action's app fees, as the form's reason; null when it holds them. The simulation
 * runs without the loop's fee, so a wallet that could not pay it passed the quote and failed at Confirm. `returned` is
 * the debt token the action pays the wallet before the fee is taken.
 */
async function loopFeeShortfall(ctx: QuoteContext, fee: LoopFeeLeg | null, returned: bigint): Promise<string | null> {
  const { debt } = ctx.market
  const pledgeFee = ctx.pledge && lower(ctx.pledge.call.feeToken) === lower(debt.address) ? ctx.pledge.call.fee : 0n
  const needed = pledgeFee + (fee?.amount ?? 0n)
  if (needed <= 0n) return null
  const balance = await walletBalance(ctx.chain, ctx.account, debt.address)
  return balance === null || balance + returned >= needed ? null : feeNeededMessage(needed, debt.decimals, debt.symbol)
}

/** Mid price of the pool in other-token per debt-token (whole tokens). */
function midOtherPerDebt(ctx: QuoteContext) {
  const raw = (Number(ctx.pool.sqrtPriceX96) / 2 ** 96) ** 2
  const scale = 10 ** (ctx.pool.debtDecimals - ctx.pool.otherDecimals)
  return (ctx.pool.debtIsToken0 ? raw : 1 / raw) * scale
}

function tradeOf(
  ctx: QuoteContext,
  soldUnits: bigint,
  boughtUnits: bigint,
  sellsDebt: boolean,
): LoopTransactionPreview["trade"] {
  if (soldUnits <= 0n) return null
  const debtSymbol = ctx.market.debt.symbol
  const sold = Number(soldUnits) / 10 ** (sellsDebt ? ctx.pool.debtDecimals : ctx.pool.otherDecimals)
  const bought = Number(boughtUnits) / 10 ** (sellsDebt ? ctx.pool.otherDecimals : ctx.pool.debtDecimals)
  const mid = sellsDebt ? midOtherPerDebt(ctx) : 1 / midOtherPerDebt(ctx)
  const rate = sold > 0 ? bought / sold : 0
  return {
    sold,
    soldSymbol: sellsDebt ? debtSymbol : ctx.otherSymbol,
    bought,
    boughtSymbol: sellsDebt ? ctx.otherSymbol : debtSymbol,
    rate,
    priceDifferencePct: mid > 0 ? Math.max(0, (1 - rate / mid) * 100) : 0,
  }
}

/**
 * Quotes an intent against the chain: reads the NFT, the account, the pool price and the hook fee (and for a GHO debt,
 * the routes of both legs); plans the steps (or the unwind); simulates the borrow router call with loose minimums and
 * no fee from the wallet; tightens the minimums to the simulated result less slippage; simulates the signed call once
 * more. The preview carries those exact router arguments; sending adds the fee and its pull.
 */
export async function previewLoopOnChain(deps: LoopExecutionDeps, intent: LoopIntent): Promise<LoopTransactionPreview> {
  const market = deps.market(intent.marketSlug)
  try {
    const ctx = await readQuoteContext(deps, intent)
    const preview = intent.actionType === "loop" ? await previewGrow(deps, intent, ctx) : await previewUnwind(deps, intent, ctx)
    const walletSteps = preview.reviewed ? await planLoopWalletSteps(deps, intent.walletId, preview.reviewed, market?.debt.symbol) : null
    return walletSteps ? { ...preview, walletSteps } : preview
  } catch (error) {
    const reason =
      error instanceof LoopQuoteError ? error.message : "The quote could not be read from the chain. Try again."
    return blockedPreview(intent, market, reason)
  }
}

async function previewGrow(
  deps: LoopExecutionDeps,
  intent: LoopIntent,
  ctx: QuoteContext,
): Promise<LoopTransactionPreview> {
  const { market } = ctx
  const slippageBps = intent.slippageBps ?? deps.slippageBps ?? LOOP_DEFAULT_SLIPPAGE_BPS
  const rates = { swapFeeApr: market.swapFeeApr, borrowApy: market.debt.borrowApy }
  const routing = ctx.routed ? await readRouting(ctx, "in") : null
  const quote = quoteLoop({
    position: ctx.position,
    pool: ctx.pool,
    prices: ctx.prices,
    targetLeverage: intent.targetLeverage ?? 1,
    minHealthFactor: market.minHealthFactor,
    maxLeverage: market.maxLeverage,
    slippageBps,
    ...(routing ? { routed: routing.pricing } : {}),
  })
  const base: LoopTransactionPreview = {
    intent,
    allowed: false,
    warnings: quote.warnings,
    validationErrors: quote.errors,
    riskLabel: riskLabel(quote.after.healthFactor, market.minHealthFactor),
    before: snapshot(quote.before, rates),
    after: snapshot(quote.after, rates),
    stepCount: quote.steps.length,
    collateralFactor: market.collateralFactor,
    amounts: {
      borrowedUsd: quote.totals.borrowedUsd,
      repaidUsd: 0,
      liquidityValueChangeUsd: Number(quote.totals.estLiquidityAdded) * ctx.creditPerLiquidity,
      returnedUsd: 0,
    },
    rates,
    executionCostUsd: quote.costs.swapFeesUsd,
    otherSymbol: ctx.otherSymbol,
    trade: tradeOf(ctx, quote.totals.swappedIn, quote.totals.estSwappedOut, true),
    platformFee: { action: "loop", usd: loopFeeLeg("loop", quote.totals.borrowed, ctx)?.usd ?? 0 },
    reviewed: null,
  }
  if (quote.errors.length > 0) return base
  if (market.availableLiquidityUsd != null && quote.totals.borrowedUsd > market.availableLiquidityUsd) {
    return { ...base, validationErrors: ["This position borrows more than the market can lend. Lower the target."] }
  }

  // Read alongside the simulation, which takes the longest.
  const executor = readLoopExecutor(ctx.chain, market.hook).catch(() => null)
  const feeShort = await loopFeeShortfall(ctx, loopFeeLeg("loop", quote.totals.borrowed, ctx), 0n)
  if (feeShort) return { ...base, validationErrors: [feeShort] }

  const target = loopTarget(intent, market)
  const legRouting = routing
    ? { routes: routing.routes, sqrtPriceX96: ctx.pool.sqrtPriceX96, limitBps: slippageBps * Math.max(1, quote.steps.length) }
    : null
  const looseSteps = quote.steps.map((step) => ({
    ...stripEstimates(step),
    ...(step.legs
      ? { legs: step.legs.map((leg) => ({ ...leg, minAmountOut: leg.amountIn > 0n ? 1n : 0n })) as [LoopRouteLeg, LoopRouteLeg] }
      : {}),
  }))
  const looseCall = loopRouterCall(
    "loop",
    ctx.refs.adapter,
    target,
    { steps: looseSteps, limits: looseLoopLimits(market.minHealthFactor, ctx.deadline) },
    legRouting,
  )
  const loose = await simulateLoopCall(ctx, looseCall)
  if (!loose.ok) return { ...base, validationErrors: [loopRejection(loose.error)] }
  const simulated = decodeFunctionResult({ abi: avanaBorrowRouterAbi, functionName: "loop", data: loose.data })
  const tight = tightenLoopQuote(
    quote,
    {
      liquidityAdded: simulated.liquidityAdded,
      finalDebt: simulated.finalDebt,
      healthFactor: simulated.healthFactor,
      swappedOut: simulated.swappedOut,
      routedOut: [simulated.routedOut[0], simulated.routedOut[1]],
    },
    { slippageBps, minHealthFactor: market.minHealthFactor, deadline: ctx.deadline },
  )
  const call = loopRouterCall("loop", ctx.refs.adapter, target, tight, legRouting)
  const check = await simulateLoopCall(ctx, call, true)
  if (!check.ok) return { ...base, validationErrors: [loopRejection(check.error)] }

  const debtUnitUsd = ctx.prices.debtUsd / 10 ** market.debt.decimals
  const finalHf = hfFromWad(simulated.healthFactor)
  // Front-end fee on the total borrowed, paid in the debt token.
  const fee = loopFeeLeg("loop", simulated.borrowed, ctx)
  const after = snapshot(
    {
      collateralValueUsd: ctx.position.collateralValueUsd + Number(simulated.liquidityAdded) * ctx.creditPerLiquidity,
      debtValueUsd: Number(simulated.finalDebt) * debtUnitUsd,
      healthFactor: finalHf,
    },
    rates,
  )
  return {
    ...base,
    allowed: true,
    validationErrors: [],
    riskLabel: riskLabel(finalHf, market.minHealthFactor),
    after,
    amounts: {
      ...base.amounts,
      borrowedUsd: Number(simulated.borrowed) * debtUnitUsd,
      liquidityValueChangeUsd: Number(simulated.liquidityAdded) * ctx.creditPerLiquidity,
    },
    trade: tradeOf(ctx, simulated.swappedIn, simulated.swappedOut, true),
    platformFee: { action: "loop", usd: fee?.usd ?? 0 },
    fees: loopFees(ctx, fee),
    receives: loopReceives(ctx, simulated),
    ...(check.gasUsed ? { gasUnits: Number(check.gasUsed) } : {}),
    pledges: Boolean(ctx.pledge),
    ...(ctx.pledge ? { pledgedUsd: Number(ctx.pledge.lp.valueUsd6) / 1e6 } : {}),
    reviewed: {
      chainId: market.chainId,
      router: ctx.router,
      call,
      deadline: ctx.deadline,
      fee,
      executor: await executor,
      ...(ctx.pledge ? { pledge: ctx.pledge } : {}),
    },
  }
}

/** The position, hook, market and debt reserve the LP reviewed, as the adapter checks them. */
function loopTarget(intent: LoopIntent, market: LoopMarket): LoopTarget {
  return {
    positionKey: parseLoopPositionId(intent.positionId)!.positionKey,
    hook: market.hook,
    marketId: BigInt(market.marketId),
    reserveId: BigInt(market.debt.reserveId),
  }
}

/**
 * Shown when the chain refuses a loop because its swap costs leave the account under the market's minimum health
 * factor (`HealthFactorBelowThreshold()`): the target leverage is out of reach at current prices.
 */
export const LOOP_LEVERAGE_TOO_HIGH =
  "This leverage would leave the health factor below the market's minimum at current prices. Lower the target."

/**
 * Shown when a loop's swap legs move the route pools past their minimum output: the Universal Router's
 * `V3TooLittleReceived()` and v4-periphery's `V4TooLittleReceived(uint256,uint256)`. On anvil a 2x GHO loop reverted
 * with the latter (the route pools too shallow for the size), and the card only said the chain rejected it.
 */
export const LOOP_PRICE_IMPACT_TOO_HIGH = "The price impact of this change is too high. Lower the target."

/**
 * The reason a simulated loop or unwind was refused. A loop is sized by its target, so a health factor or a swap
 * refusal says to lower the target; any other reason is the one every action gives (`revertReason`).
 */
function loopRejection(error: unknown): string {
  if (error instanceof LoopQuoteError) return error.message
  const kind = revertKind(error)
  if (kind === "health") return LOOP_LEVERAGE_TOO_HIGH
  if (kind === "price") return LOOP_PRICE_IMPACT_TOO_HIGH
  return kind ? REVERT_REASONS[kind] : revertReason(error)
}

/** Simulates a Loop router call from the wallet with no fee and no pull (the fee leg is added when sending). */
async function simulateLoopCall(
  ctx: Pick<QuoteContext, "chain" | "account" | "router"> & { pledge?: LoopPledge | null },
  call: LoopRouterCall,
  /** Also asks how much gas it uses, for the network cost row; a node that cannot say answers without it. */
  withGas = false,
): Promise<{ ok: true; data: Hex; gasUsed?: bigint } | { ok: false; error: unknown }> {
  const loop = { to: ctx.router, data: encodeLoopRouterCall(call, 0n, NO_PULL) }
  if (!ctx.pledge) {
    const measured = withGas ? await ctx.chain.simulateCalls?.({ account: ctx.account, calls: [loop] }) : null
    return measured ?? ctx.chain.call({ account: ctx.account, ...loop })
  }
  // The NFT is pledged by its own transaction first: the review simulates that pledge (its NFT approval and fee
  // allowance first) and the loop in order on the node, which the wallet then sends one transaction at a time.
  const simulated = await ctx.chain.simulateCalls?.({ account: ctx.account, calls: [...pledgeCalls(ctx.router, ctx.pledge), loop] })
  if (!simulated) return { ok: false, error: new LoopQuoteError(LOOP_PLEDGE_FIRST) }
  // The gas of the pledge and the loop: the approvals ahead of them are counted from the review's wallet steps.
  if (!simulated.ok) return simulated
  const byCall = simulated.gasUsedByCall
  return byCall && byCall.length >= 2 ? { ...simulated, gasUsed: byCall.at(-2)! + byCall.at(-1)! } : simulated
}

/** The calls that pledge `pledge` from the wallet without a signature: the NFT's approval, the fee's, then the pledge. */
function pledgeCalls(router: Address, pledge: LoopPledge) {
  const { call, lp } = pledge
  return [
    { to: call.npm, data: encodeFunctionData({ abi: NFT_APPROVE_ABI, functionName: "approve", args: [call.lpVault, lp.tokenId] }) },
    ...(call.fee > 0n ? [approveCall(call.feeToken, router, call.fee)] : []),
    { to: router, data: encodeBorrowRouterCall(pledge.adapter, call, NO_PULL, NO_NFT_PERMIT) },
  ]
}

const NFT_APPROVE_ABI = parseAbi(["function approve(address to, uint256 tokenId)"])

const stripEstimates = ({
  borrowAmount,
  swapAmount,
  minSwapOut,
  sqrtPriceLimitX96,
  minLiquidityAdded,
}: {
  borrowAmount: bigint
  swapAmount: bigint
  minSwapOut: bigint
  sqrtPriceLimitX96: bigint
  minLiquidityAdded: bigint
}) => ({ borrowAmount, swapAmount, minSwapOut, sqrtPriceLimitX96, minLiquidityAdded })

async function readFlashPremiumBps(chain: LoopChain, hook: Address) {
  try {
    // The flash pool is the executor's, which the hook names.
    const executor = await readLoopExecutor(chain, hook)
    const pool = (await chain.readContract({
      address: executor,
      abi: LOOP_EXECUTOR_ABI,
      functionName: "FLASH_POOL",
    })) as Address
    const premium = (await chain.readContract({
      address: pool,
      abi: AAVE_V3_POOL_PREMIUM_ABI,
      functionName: "FLASHLOAN_PREMIUM_TOTAL",
    })) as bigint
    return Number(premium)
  } catch {
    return LOOP_DEFAULT_FLASH_PREMIUM_BPS
  }
}

async function previewUnwind(
  deps: LoopExecutionDeps,
  intent: LoopIntent,
  ctx: QuoteContext,
): Promise<LoopTransactionPreview> {
  const { market } = ctx
  const kind = intent.actionType === "close" ? "close" : "deleverage"
  const slippageBps = intent.slippageBps ?? deps.slippageBps ?? LOOP_DEFAULT_SLIPPAGE_BPS
  const rates = { swapFeeApr: market.swapFeeApr, borrowApy: market.debt.borrowApy }
  const flashPremiumBps = await readFlashPremiumBps(ctx.chain, market.hook)
  const routing = ctx.routed ? await readRouting(ctx, "out") : null
  const quote = quoteUnwind({
    kind,
    position: ctx.position,
    pool: ctx.pool,
    prices: ctx.prices,
    ...(kind === "deleverage" ? { targetLeverage: intent.targetLeverage ?? 1 } : {}),
    minHealthFactor: market.minHealthFactor,
    slippageBps,
    flashPremiumBps,
    ...(kind === "close" ? { otherCollateralUsd: ctx.otherCollateralUsd, accountDebtUsd: ctx.accountDebtUsd } : {}),
    ...(routing ? { routed: routing.pricing } : {}),
  })
  const base: LoopTransactionPreview = {
    intent,
    allowed: false,
    warnings: quote.warnings,
    validationErrors: quote.errors,
    riskLabel: riskLabel(quote.after.healthFactor, market.minHealthFactor),
    before: snapshot(quote.before, rates),
    after: snapshot(quote.after, rates),
    stepCount: 1,
    collateralFactor: market.collateralFactor,
    amounts: {
      borrowedUsd: 0,
      repaidUsd: quote.estRepaidUsd,
      liquidityValueChangeUsd: -Number(quote.liquidityToRemove) * ctx.creditPerLiquidity,
      returnedUsd: quote.estReturnedUsd,
    },
    rates,
    executionCostUsd: quote.costs.swapFeesUsd + quote.costs.flashPremiumUsd,
    otherSymbol: ctx.otherSymbol,
    trade: tradeOf(ctx, quote.swapAmount, quote.estSwapOut, false),
    platformFee: {
      action: kind,
      usd:
        loopFeeLeg(
          kind,
          BigInt(Math.floor(quote.estRepaidUsd / (ctx.prices.debtUsd / 10 ** market.debt.decimals) || 0)),
          ctx,
        )?.usd ?? 0,
    },
    reviewed: null,
  }
  if (quote.errors.length > 0) return base

  const target = loopTarget(intent, market)
  const legRouting = routing ? { routes: routing.routes, sqrtPriceX96: ctx.pool.sqrtPriceX96, limitBps: slippageBps } : null
  const executor = readLoopExecutor(ctx.chain, market.hook).catch(() => null)
  const loose = looseUnwindParams(quote, ctx.pool, market.minHealthFactor, ctx.deadline, slippageBps)
  const first = await simulateLoopCall(ctx, loopRouterCall(kind, ctx.refs.adapter, target, { params: loose }, legRouting))
  if (!first.ok) return { ...base, validationErrors: [loopRejection(first.error)] }
  const simulated = decodeFunctionResult({ abi: avanaBorrowRouterAbi, functionName: kind, data: first.data })
  const params = tightenUnwindParams(
    quote,
    loose,
    {
      ...simulated,
      routedIn: [simulated.routedIn[0], simulated.routedIn[1]],
      routedOut: [simulated.routedOut[0], simulated.routedOut[1]],
    },
    { slippageBps, minHealthFactor: market.minHealthFactor, debtIsToken0: ctx.pool.debtIsToken0 },
  )
  const call = loopRouterCall(kind, ctx.refs.adapter, target, { params }, legRouting)
  const check = await simulateLoopCall(ctx, call, true)
  if (!check.ok) return { ...base, validationErrors: [loopRejection(check.error)] }

  const debtUnitUsd = ctx.prices.debtUsd / 10 ** market.debt.decimals
  const finalHf = hfFromWad(simulated.healthFactor)
  const removedUsd = Number(simulated.liquidityRemoved) * ctx.creditPerLiquidity
  // Front-end fee on the debt repaid: `deleverage` for Reduce leverage, `close` for Close.
  const fee = loopFeeLeg(kind, simulated.repaid, ctx)
  // The unwind returns the debt token it did not need before the router takes the fee.
  const feeShort = await loopFeeShortfall(ctx, fee, simulated.refundedDebt)
  if (feeShort) return { ...base, validationErrors: [feeShort] }
  const after = snapshot(
    {
      collateralValueUsd: kind === "close" ? 0 : Math.max(0, ctx.position.collateralValueUsd - removedUsd),
      debtValueUsd: Number(simulated.finalDebt) * debtUnitUsd,
      healthFactor: finalHf,
    },
    rates,
  )
  return {
    ...base,
    allowed: true,
    validationErrors: [],
    riskLabel: riskLabel(finalHf, market.minHealthFactor),
    after,
    amounts: {
      ...base.amounts,
      repaidUsd: Number(simulated.repaid) * debtUnitUsd,
      liquidityValueChangeUsd: -removedUsd,
    },
    // One-time costs: the unwind swap's LP fee and the flash loan's premium as the chain charged it.
    executionCostUsd: quote.costs.swapFeesUsd + Number(simulated.premium) * debtUnitUsd,
    trade: tradeOf(ctx, simulated.swappedIn, simulated.swappedOut, false),
    platformFee: { action: kind, usd: fee?.usd ?? 0 },
    fees: loopFees(ctx, fee),
    receives: loopReceives(ctx, simulated),
    ...(check.gasUsed ? { gasUnits: Number(check.gasUsed) } : {}),
    reviewed: {
      chainId: market.chainId,
      router: ctx.router,
      call,
      deadline: ctx.deadline,
      fee,
      executor: await executor,
    },
  }
}

/** What `loop.position` takes as `live`, and the LPVault it is keyed by. */
export type LoopLiveReads = {
  lpVault: string
  live: { uncollected?: [string, string]; debts: { reserveId: string; debt: string }[] }
}

/**
 * The chain reads a position's cash flow needs: the account's current debt in the loop's reserve and the NFT's
 * claimable fees (what `collectFees` would pay: the LP vault's `feesOf`, the pool's uncollected fees plus those the
 * vault holds). Fees already held count inside the claimable figure, so `held` is left out; the baseline is unknown
 * here and counts as 0 on the server.
 */
export async function readLoopLive(
  deps: LoopReadDeps,
  wallet: string,
  market: LoopMarket,
  position: Pick<LoopPosition, "positionKey" | "marketId">,
): Promise<LoopLiveReads | null> {
  // The NFT's own band market holds its account.
  market = loopMarketForBand(market, position.marketId) ?? market
  const refs = deps.refs(wallet)
  const chainRefs = refs ? marketRefs(refs, market) : null
  const chain = deps.chain(market.chainId)
  if (!refs || !chainRefs || !chain) return null
  const [debt, fees] = await Promise.all([
    readDebt(chain, chainRefs.account, market.debt.reserveId),
    (
      chain.readContract({
        address: chainRefs.lpVault,
        abi: lpVaultAbi,
        functionName: "feesOf",
        args: [position.positionKey as Hex],
      }) as Promise<readonly [bigint, bigint]>
    ).catch(() => null),
  ])
  return {
    lpVault: chainRefs.lpVault,
    live: {
      ...(fees ? { uncollected: [String(fees[0] ?? 0n), String(fees[1] ?? 0n)] as [string, string] } : {}),
      debts: [{ reserveId: market.debt.reserveId, debt: debt.toString() }],
    },
  }
}

/** The hook's LoopExecutor (`LoopHook.EXECUTOR()`), which emits the loop and unwind totals. */
export async function readLoopExecutor(chain: Pick<LoopChain, "readContract">, hook: Address) {
  return (await chain.readContract({ address: hook, abi: LOOP_HOOK_ABI, functionName: "EXECUTOR" })) as Address
}

/** `LoopExecuted` / `UnwindExecuted` totals of a receipt, for the success screen. */
export function parseLoopReceiptTotals(logs: readonly Log[], executor?: Address | null): LoopExecutionTotals | null {
  // Only the LoopExecutor's own events count: another contract emitting the same signature is ignored.
  const own = executor ? logs.filter((log) => lower(log.address) === lower(executor)) : logs
  const events = parseEventLogs({ abi: LOOP_EXECUTOR_ABI, logs: own as Log[], strict: false })
  for (const event of events) {
    if (event.eventName === "LoopExecuted" && event.args.totals) {
      const totals = event.args.totals
      return {
        liquidityChange: BigInt(totals.liquidityAdded),
        finalDebt: totals.finalDebt,
        healthFactor: totals.healthFactor,
      }
    }
    if (event.eventName === "UnwindExecuted" && event.args.totals) {
      const totals = event.args.totals
      return {
        liquidityChange: -BigInt(totals.liquidityRemoved),
        finalDebt: totals.finalDebt,
        healthFactor: totals.healthFactor,
        repaid: totals.repaid,
        ...(event.args.wallet ? { received: tokensReceived(logs, event.args.wallet) } : {}),
      }
    }
  }
  return null
}

export { tokensReceived }

function result(
  deps: LoopExecutionDeps,
  intent: LoopIntent,
  status: "success" | "failed",
  hash: string,
  extra: Omit<Partial<LoopTransactionResult>, "id" | "hash" | "status" | "actionType" | "timestamp"> = {},
): LoopTransactionResult {
  return { id: intent.id, hash, status, actionType: intent.actionType, timestamp: deps.now?.() ?? Date.now(), ...extra }
}

/**
 * The wallet prompts `executeLoopReviewed` asks for with `reviewed`, in order, from the same reads and without sending
 * anything: the fee's pull (`planRouterPull`), then the router transaction. A Loop open lists its pledge first: from a
 * wallet with a call mode the NFT's approval, one exact approval per fee token, the pledge and the loop (one window
 * when atomic); from one that signs, the pledge's NFT permit and pull, the pledge, then the loop fee's pull and the
 * loop. Null when they cannot be read.
 */
export async function planLoopWalletSteps(
  deps: Pick<LoopExecutionDeps, "chain" | "routers" | "callMode">,
  owner: string,
  reviewed: LoopReviewedCall,
  feeSymbol?: string,
): Promise<WalletStep[] | null> {
  const chain = deps.chain(reviewed.chainId)
  const routers = (deps.routers ?? routerAddresses)(reviewed.chainId)
  if (!chain || !routers || !isAddress(owner)) return null
  try {
    const feeLegs = reviewed.fee ? [{ token: reviewed.fee.token, amount: reviewed.fee.amount }] : []
    const symbolOf = feeSymbol ? { symbolOf: (token: Address) => (reviewed.fee && lower(token) === lower(reviewed.fee.token) ? feeSymbol : undefined) } : {}
    if (reviewed.pledge) {
      const calls = (await deps.callMode?.(reviewed.chainId)) ?? null
      const { call } = reviewed.pledge
      const pullOf = (legs: { token: Address; amount: bigint }[]) =>
        planPullSteps({ chain, owner, chainId: reviewed.chainId, spender: reviewed.router, permit2: routers.permit2, legs, ...symbolOf, calls })
      const nft = await planLpVaultNftPermit({ chain, owner, chainId: reviewed.chainId, router: reviewed.router, npm: call.npm, tokenId: call.tokenId, lpVault: call.lpVault, calls })
      // With a call queue the pledge's approval covers the loop's fee too; signing, each pulls its own.
      const pledgePull = await pullOf([...borrowRouterLegs(call), ...(calls ? feeLegs : [])])
      // Permit2's one-time approval for a token the pledge already approves is not asked again.
      const approvedFirst = (step: WalletStep) =>
        step.oneTime && pledgePull.some((first) => first.oneTime && first.kind === step.kind && first.token && step.token && lower(first.token) === lower(step.token))
      const loopPull = calls ? [] : (await pullOf(feeLegs)).filter((step) => !approvedFirst(step))
      return walletWindows([...nft, ...pledgePull, { kind: "transaction", purpose: "pledge" }, ...loopPull, TRANSACTION_STEP], calls)
    }
    return await planRouterPull({
      chain,
      owner,
      chainId: reviewed.chainId,
      spender: reviewed.router,
      permit2: routers.permit2,
      legs: feeLegs,
      ...(feeSymbol ? { symbolOf: () => feeSymbol } : {}),
    })
  } catch {
    return null
  }
}

/**
 * Sends exactly the reviewed router call as the action's one transaction. Before any signature it checks the deadline
 * against the chain's latest block and simulates the reviewed arguments from the wallet (without the fee); either
 * failing means the quote expired and the LP reviews a new one. Then the fee's pull (one Permit2 or EIP-2612 signature,
 * none with an allowance) and the call, simulated once more and sent to the borrow router. Resolves with a failed result
 * (never throws) for anything the chain or the wallet refuses.
 */
export async function executeLoopReviewed(
  deps: LoopExecutionDeps,
  intent: LoopIntent,
  reviewed: LoopReviewedCall,
): Promise<LoopTransactionResult> {
  const chain = deps.chain(reviewed.chainId)
  if (!chain) return result(deps, intent, "failed", "", { error: "This network is unavailable." })
  try {
    // A Loop open (its NFT pledged first) sends its setup as calls; increase, deleverage and close stay as they are.
    const wallet = reviewed.pledge ? await deps.wallet(reviewed.chainId, { calls: "action" }) : await deps.wallet(reviewed.chainId)
    if (!wallet || lower(wallet.account) !== lower(intent.walletId)) {
      return result(deps, intent, "failed", "", {
        chainId: reviewed.chainId,
        error: "Connect the selected wallet on this network.",
      })
    }
    const routers = (deps.routers ?? routerAddresses)(reviewed.chainId)
    if (!routers || lower(routers.borrowRouter) !== lower(reviewed.router)) throw new LoopQuoteExpiredError()
    const latest = await chain.latestBlockTimestamp()
    if (Number(latest) + LOOP_SEND_MARGIN_SECONDS >= reviewed.deadline) throw new LoopQuoteExpiredError()
    const check = await simulateLoopCall(
      { chain, account: wallet.account, router: reviewed.router, pledge: reviewed.pledge ?? null },
      reviewed.call,
    )
    if (!check.ok) throw new LoopQuoteExpiredError()

    const recorder = deps.recordIntent ?? recordSubmittedIntent
    const record = (kind: string) => (hash: Hex) =>
      recordSentHashes(recorder, { chainId: reviewed.chainId, wallet: wallet.account, kind, hashes: [hash] })
    const feeLegs = reviewed.fee ? [{ token: reviewed.fee.token, amount: reviewed.fee.amount }] : []
    const pledgeLp = reviewed.pledge?.lp
    const pledgedMarket = pledgeLp ? deps.refs(intent.walletId)?.markets?.find((entry) => sameMarket(entry, pledgeLp)) : undefined
    let pledgedApart = false
    if (reviewed.pledge) {
      // The pledge goes first: the router has no pledge-and-loop call. A wallet with a call queue approves the pledge's
      // and the loop's fees together (one exact approval per token) and, when atomic, sends the pledge and the loop in
      // one batch; otherwise the pledge is its own transaction.
      const { adapter, call: pledgeCall } = reviewed.pledge
      const deadline = BigInt(reviewed.deadline)
      const nft = await lpVaultNftPermit({
        chain,
        wallet,
        router: reviewed.router,
        npm: pledgeCall.npm,
        tokenId: pledgeCall.tokenId,
        lpVault: pledgeCall.lpVault,
        deadline,
        onApproval: record("approve"),
      })
      const pledgePull = await buildPull({
        chain,
        wallet,
        spender: reviewed.router,
        permit2: routers.permit2,
        legs: [...borrowRouterLegs(pledgeCall), ...(wallet.batch ? feeLegs : [])],
        deadline,
        ...(deps.permit2Nonce ? { nonce: deps.permit2Nonce } : {}),
        onApproval: record("approve"),
      })
      const pledgeTx = { to: reviewed.router, data: encodeBorrowRouterCall(adapter, pledgeCall, pledgePull, nft) }
      if (wallet.batch?.mode === "atomic") wallet.batch.queued.push({ ...pledgeTx, step: { kind: "transaction", purpose: "pledge" } })
      else {
        const pledged = await sendRouterCall({ chain, wallet, call: pledgeTx, onSubmitted: record("pledge") })
        if (pledged.status !== "success") {
          return result(deps, intent, "failed", pledged.hash, { chainId: reviewed.chainId, error: PLEDGE_REVERTED })
        }
        pledgedApart = true
      }
    }
    const fee = reviewed.fee?.amount ?? 0n
    const pull = await buildPull({
      chain,
      wallet,
      spender: reviewed.router,
      permit2: routers.permit2,
      // The pledge's approval already covers the loop's fee.
      legs: reviewed.pledge && wallet.batch ? [] : feeLegs,
      deadline: BigInt(reviewed.deadline),
      ...(deps.permit2Nonce ? { nonce: deps.permit2Nonce } : {}),
      onApproval: record("approve"),
    })
    const sent = await sendRouterCall({
      chain,
      wallet,
      call: { to: reviewed.router, data: encodeLoopRouterCall(reviewed.call, fee, pull) },
      onSubmitted: record(intent.actionType),
    })
    if (sent.status !== "success") {
      // A pledge sent on its own still stands: its account is read as Borrow reads one.
      if (pledgedApart) deps.onConfirmed?.(pledgedMarket, wallet.account)
      return result(deps, intent, "failed", sent.hash, { chainId: reviewed.chainId, error: "The transaction reverted." })
    }
    // An open that pledged its NFT made the account: the next read asks the chain for it, the index is behind.
    deps.onConfirmed?.(pledgedMarket, wallet.account)
    const totals = parseLoopReceiptTotals(sent.logs, reviewed.executor)
    return result(deps, intent, "success", sent.hash, {
      chainId: reviewed.chainId,
      feeIncluded: true,
      ...(totals ? { totals } : {}),
    })
  } catch (error) {
    // A refusal a new quote cannot change (no fee balance, a paused market) says so instead of "Quote expired".
    const kind = error instanceof RouterCallRejectedError ? revertKind(error.cause) : null
    if (kind && kind !== "price" && kind !== "health" && kind !== "expired")
      return result(deps, intent, "failed", "", { chainId: reviewed.chainId, error: REVERT_REASONS[kind] })
    if (error instanceof LoopQuoteExpiredError || error instanceof RouterCallRejectedError) {
      return result(deps, intent, "failed", "", { chainId: reviewed.chainId, error: "Quote expired", expired: true })
    }
    if (isUserRejection(error))
      return result(deps, intent, "failed", "", { chainId: reviewed.chainId, error: "You rejected the transaction." })
    return result(deps, intent, "failed", "", { chainId: reviewed.chainId, error: sendMessageOf(error) ?? "The transaction failed." })
  }
}

