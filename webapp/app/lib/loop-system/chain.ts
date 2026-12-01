import { lpVaultAbi } from "@avana/protocol/abis"
import {
  decodeFunctionResult,
  encodeAbiParameters,
  encodeFunctionData,
  keccak256,
  maxUint256,
  parseAbi,
  parseEventLogs,
  toHex,
  type Address,
  type Hex,
  type Log,
} from "viem"
import { readAccountData, readDebt, readPledgedPositions } from "@/app/lib/borrow-system/current-account"
import { adapterFor, type ChainBorrowRefs } from "@/app/lib/borrow-system/chain-refs"
import type { ChainBorrowAccountRef, ChainDebtReserveRef } from "@/app/lib/borrow-system/chain-positions"
import { isUserRejection } from "@/app/lib/swap-system/swap-execution"
import { buildActionBatch, sendActionBatch, type BatchChain, type Call } from "@/app/lib/fees/fee-batch"
import { frontendFeeAmount, frontendFeeRules, isFeeAction } from "@/app/lib/fees/front-end-fee"
import { recordSentHashes, recordSubmittedIntent, type IntentRecorder } from "@/app/lib/intents/record-intent"
import {
  AAVE_V3_POOL_PREMIUM_ABI,
  LOOP_ADAPTER_ABI,
  LOOP_EXECUTOR_ABI,
  LOOP_HOOK_ABI,
  POOL_MANAGER_EXTSLOAD_ABI,
} from "./abi"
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
  looseLoopLimits,
  looseUnwindParams,
  quoteLoop,
  quoteUnwind,
  tightenLoopQuote,
  tightenUnwindParams,
  type LoopPoolInput,
  type LoopPositionInput,
  type LoopPricesInput,
} from "./quote"
import { loopNetApy } from "./read-model"
import type { LoopMarket, LoopPosition } from "./types"
import { loopMarketForBand, type LoopPositionRef } from "./data"

/** What the Loop executor reads and sends on a market's chain. */
export type LoopChain = {
  readContract(args: {
    address: Address
    abi: readonly unknown[]
    functionName: string
    args?: readonly unknown[]
  }): Promise<unknown>
  latestBlockTimestamp(): Promise<bigint>
  /** `eth_call` from `account`: the return data, or the revert. */
  call(args: {
    account: Address
    to: Address
    data: Hex
  }): Promise<{ ok: true; data: Hex } | { ok: false; error: unknown }>
  /** Batch simulation for the fee leg (fee-batch.ts `BatchChain` without the recipient read). */
  batch?(): Pick<BatchChain, "simulate" | "callSucceeds">
  waitForReceipt(hash: Hex): Promise<{ status: "success" | "reverted"; logs: readonly Log[] }>
}

export type LoopWallet = {
  account: Address
  sendTransaction(call: { to: Address; data: Hex }): Promise<Hex>
  /** EIP-5792 batches: when present, the fee leg goes in one atomic batch with the call (fee-batch.ts). */
  supportsAtomicBatch?(): Promise<boolean>
  sendCalls?(calls: readonly Call[]): Promise<{ id: string }>
  waitForCalls?(id: string): Promise<{ status: "success" | "failure"; hash: Hex | null }>
}

export type LoopExecutionDeps = {
  refs(wallet: string): ChainBorrowRefs | null
  chain(chainId: number): LoopChain | null
  wallet(chainId: number): Promise<LoopWallet | null>
  market(slug: string): LoopMarket | null
  onConfirmed?(): void
  now?: () => number
  slippageBps?: number
  /** Reports each sent transaction to Convex; defaults to `recordSubmittedIntent`. */
  recordIntent?: IntentRecorder
}

/** Seconds before the deadline a reviewed call is still sent; later, it is treated as expired. */
export const LOOP_SEND_MARGIN_SECONDS = 15
const POOLS_SLOT = 6n
const VALUE_TO_USD6 = 10n ** 20n
const RAY = 10n ** 27n
const WAD = 10n ** 18n
const V4_INTEGRATION_ABI = parseAbi(["function POOL_MANAGER() view returns (address)"])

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

function marketRefs(refs: ChainBorrowRefs, market: LoopMarket): MarketChainRefs | null {
  const account = refs.accounts.find(
    (a) =>
      a.chainId === market.chainId &&
      a.marketId === market.marketId &&
      (a.integrationId === undefined || a.integrationId === market.integrationId),
  )
  if (!account) return null
  const reserve = refs.debtReserves.find(
    (r) =>
      r.chainId === market.chainId && lower(r.spoke) === lower(account.spoke) && r.reserveId === market.debt.reserveId,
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

async function readAccount(chain: LoopChain, refs: MarketChainRefs, market: LoopMarket): Promise<AccountRead> {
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

/** The wallet's pledged NFTs in the Loop markets, with the account figures each one's quote starts from. */
export async function readLoopPositions(
  deps: Pick<LoopExecutionDeps, "refs" | "chain">,
  wallet: string,
  markets: readonly LoopMarket[],
  /** `loop.positionsForWallet`: when given, only the NFTs it lists as still pledged are read. */
  positionRefs: readonly LoopPositionRef[] | null = null,
): Promise<LoopPosition[]> {
  const refs = deps.refs(wallet)
  if (!refs) return []
  const listed = positionRefs
    ? new Set(
        positionRefs.filter((ref) => ref.held).map((ref) => `${ref.chainId}:${ref.marketId}:${lower(ref.positionKey)}`),
      )
    : null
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
            .filter((r) => !listed || listed.has(`${market.chainId}:${market.marketId}:${lower(r.key)}`))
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
      } catch {
        return []
      }
    }),
  )
  return out.flat()
}

type QuoteContext = {
  market: LoopMarket
  chain: LoopChain
  refs: MarketChainRefs
  position: LoopPositionInput
  pool: LoopPoolInput
  prices: LoopPricesInput
  otherSymbol: string
  creditPerLiquidity: number
  /** Credit of the account's other NFTs in the market (USD). */
  otherCollateralUsd: number
  accountDebtUsd: number
  deadline: number
  account: Address
}

async function readQuoteContext(deps: LoopExecutionDeps, intent: LoopIntent): Promise<QuoteContext> {
  const poolMarket = deps.market(intent.marketSlug)
  if (!poolMarket) throw new LoopQuoteError("This Loop market is not available.")
  // The quote runs in the band market the NFT was routed to at pledge (RiskModule.routeOf), never one the LP picks.
  const parsed = parseLoopPositionId(intent.positionId)
  const market = parsed ? loopMarketForBand(poolMarket, parsed.marketId) : null
  if (!parsed || !market) throw new LoopQuoteError("Choose a pledged position in this market.")
  if (market.status !== "active" && intent.actionType === "loop")
    throw new LoopQuoteError("This market is paused for new loops.")
  const refs = deps.refs(intent.walletId)
  const chainRefs = refs ? marketRefs(refs, market) : null
  const chain = deps.chain(market.chainId)
  if (!refs) throw new LoopQuoteError("Your accounts are still loading.")
  if (!chainRefs || !chain) throw new LoopQuoteError("Pledge a Uniswap v4 position in this market first.")

  const debtIsToken0 = lower(market.token0.address) === lower(market.debt.address)
  const other = debtIsToken0 ? market.token1 : market.token0
  const poolManagerPromise = chain.readContract({
    address: chainRefs.lpVault,
    abi: V4_INTEGRATION_ABI,
    functionName: "POOL_MANAGER",
  }) as Promise<Address>
  const [account, info, poolManager, latest] = await Promise.all([
    readAccount(chain, chainRefs, market),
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
  if (!record) throw new LoopQuoteError("This position is not pledged in this market.")
  const totalCredit = account.records.reduce((sum, r) => sum + r.credit, 0n)
  const share = totalCredit > 0n ? Number(record.credit) / Number(totalCredit) : 1
  const value = account.collateralUsd * share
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
  const otherPrice =
    refs.tokenPrices?.find((p) => p.chainId === market.chainId && lower(p.token) === lower(other.address))?.priceUsd8 ??
    null
  const debtUsd = priceOf(chainRefs.reserve.priceUsd8) || market.debt.priceUsd || 0
  const otherUsd = priceOf(otherPrice) || other.priceUsd || 0
  return {
    market,
    chain,
    refs: chainRefs,
    position: {
      liquidity,
      tickLower: Number(tickLower),
      tickUpper: Number(tickUpper),
      collateralValueUsd: value,
      // The account's debt (every reserve) is shared by its NFTs: this one carries its credit's share, so the
      // position's leverage and health are the account's.
      debtValueUsd: account.totalDebtUsd * share,
      debtUnits: account.debtUnits,
      collateralFactor: account.healthWeight,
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
    otherCollateralUsd: Math.max(0, account.collateralUsd - value),
    accountDebtUsd: account.totalDebtUsd,
    deadline: Number(latest) + LOOP_QUOTE_TTL_SECONDS,
    account: intent.walletId as Address,
  }
}

function snapshot(
  side: { collateralValueUsd: number; debtValueUsd: number; healthFactor: number | null },
  rates: { swapFeeApr: number; borrowApr: number },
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
    netApy: loopNetApy(rates.swapFeeApr, rates.borrowApr, Number.isFinite(leverage) ? leverage : 1),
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
    rates: { swapFeeApr: market?.swapFeeApr ?? 0, borrowApr: market?.debt.borrowApy ?? 0 },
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
  return hf < 1.5 ? "warning" : "safe"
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
 * Quotes an intent against the chain: reads the NFT, the account, the pool price and the hook fee; plans the steps
 * (or the unwind); simulates the plan with loose minimums from the wallet; tightens the minimums to the simulated
 * result less slippage; simulates the signed call once more. The preview carries those exact calldata bytes.
 */
/** The block reason of a GHO loop until the executor's routed swaps are wired. */
export const LOOP_ROUTED_NOT_LIVE = "Loops that borrow GHO open once routed swaps go live."

export async function previewLoopOnChain(deps: LoopExecutionDeps, intent: LoopIntent): Promise<LoopTransactionPreview> {
  const market = deps.market(intent.marketSlug)
  // A routed debt (GHO) needs the executor's route paths, wired when its ABI lands; the quote's legs are ready.
  if (market?.debtRouted && intent.actionType === "loop") return blockedPreview(intent, market, LOOP_ROUTED_NOT_LIVE)
  try {
    const ctx = await readQuoteContext(deps, intent)
    return intent.actionType === "loop" ? await previewGrow(deps, intent, ctx) : await previewUnwind(deps, intent, ctx)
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
  const rates = { swapFeeApr: market.swapFeeApr, borrowApr: market.debt.borrowApy }
  const quote = quoteLoop({
    position: ctx.position,
    pool: ctx.pool,
    prices: ctx.prices,
    targetLeverage: intent.targetLeverage ?? 1,
    minHealthFactor: market.minHealthFactor,
    maxLeverage: market.maxLeverage,
    slippageBps,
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
    return { ...base, validationErrors: ["The loop borrows more than the market can lend. Lower the target."] }
  }

  const positionKey = parseLoopPositionId(intent.positionId)!.positionKey
  const encode = (steps: readonly unknown[], limits: unknown) =>
    encodeFunctionData({
      abi: LOOP_ADAPTER_ABI,
      functionName: "loop",
      args: [positionKey, market.hook, BigInt(market.marketId), BigInt(market.debt.reserveId), steps, limits] as never,
    })
  const loose = await ctx.chain.call({
    account: ctx.account,
    to: ctx.refs.adapter,
    data: encode(quote.steps.map(stripEstimates), looseLoopLimits(market.minHealthFactor, ctx.deadline)),
  })
  if (!loose.ok)
    return {
      ...base,
      validationErrors: ["The chain rejected this loop at current prices. Lower the target or try again."],
    }
  const simulated = decodeFunctionResult({ abi: LOOP_ADAPTER_ABI, functionName: "loop", data: loose.data })
  const tight = tightenLoopQuote(
    quote,
    {
      liquidityAdded: simulated.liquidityAdded,
      finalDebt: simulated.finalDebt,
      healthFactor: simulated.healthFactor,
      swappedOut: simulated.swappedOut,
    },
    { slippageBps, minHealthFactor: market.minHealthFactor, deadline: ctx.deadline },
  )
  const data = encode(tight.steps, tight.limits)
  const check = await ctx.chain.call({ account: ctx.account, to: ctx.refs.adapter, data })
  if (!check.ok)
    return {
      ...base,
      validationErrors: ["The chain rejected this loop at current prices. Lower the target or try again."],
    }

  const debtUnitUsd = ctx.prices.debtUsd / 10 ** market.debt.decimals
  const finalHf = hfFromWad(simulated.healthFactor)
  // Front-end fee (Q-409) on the total borrowed, paid in the debt token.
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
    reviewed: {
      chainId: market.chainId,
      to: ctx.refs.adapter,
      data,
      deadline: ctx.deadline,
      fee,
      executor: await readLoopExecutor(ctx.chain, market.hook).catch(() => null),
    },
  }
}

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
  const rates = { swapFeeApr: market.swapFeeApr, borrowApr: market.debt.borrowApy }
  const flashPremiumBps = await readFlashPremiumBps(ctx.chain, market.hook)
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

  const positionKey = parseLoopPositionId(intent.positionId)!.positionKey
  const encode = (params: unknown) =>
    encodeFunctionData({
      abi: LOOP_ADAPTER_ABI,
      functionName: kind,
      args: [positionKey, market.hook, BigInt(market.marketId), BigInt(market.debt.reserveId), params] as never,
    })
  const loose = looseUnwindParams(quote, ctx.pool, market.minHealthFactor, ctx.deadline, slippageBps)
  const first = await ctx.chain.call({ account: ctx.account, to: ctx.refs.adapter, data: encode(loose) })
  if (!first.ok) return { ...base, validationErrors: ["The chain rejected this unwind at current prices. Try again."] }
  const simulated = decodeFunctionResult({ abi: LOOP_ADAPTER_ABI, functionName: kind, data: first.data })
  const params = tightenUnwindParams(quote, loose, simulated, {
    slippageBps,
    minHealthFactor: market.minHealthFactor,
    debtIsToken0: ctx.pool.debtIsToken0,
  })
  const data = encode(params)
  const check = await ctx.chain.call({ account: ctx.account, to: ctx.refs.adapter, data })
  if (!check.ok) return { ...base, validationErrors: ["The chain rejected this unwind at current prices. Try again."] }

  const debtUnitUsd = ctx.prices.debtUsd / 10 ** market.debt.decimals
  const finalHf = hfFromWad(simulated.healthFactor)
  const removedUsd = Number(simulated.liquidityRemoved) * ctx.creditPerLiquidity
  // Front-end fee (Q-409) on the debt repaid: `deleverage` for Reduce leverage, `close` for Close.
  const fee = loopFeeLeg(kind, simulated.repaid, ctx)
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
    reviewed: {
      chainId: market.chainId,
      to: ctx.refs.adapter,
      data,
      deadline: ctx.deadline,
      fee,
      executor: await readLoopExecutor(ctx.chain, market.hook).catch(() => null),
    },
  }
}

const LENS_FEES_ABI = parseAbi([
  "struct PositionFeesView { uint256 blockNumber; uint256 timestamp; uint256 marketId; bytes32 positionKey; bool supported; bool inCustody; address depositor; uint128 liquidity; uint256[] tokensOwed; uint256[] amounts; }",
  "function getAccountFees(address wallet, uint256 marketId) view returns (PositionFeesView[])",
])

/** What `loop.position` takes as `live`, and the LPVault it is keyed by. */
export type LoopLiveReads = {
  lpVault: string
  live: { uncollected?: [string, string]; debts: { reserveId: string; debt: string }[] }
}

/**
 * The chain reads a position's cash flow needs: the account's current debt in the loop's reserve and the NFT's
 * claimable fees (what `collectFees` would pay, from the Lens). Fees already held count inside the claimable figure,
 * so `held` is left out; the baseline is unknown here and counts as 0 on the server.
 */
export async function readLoopLive(
  deps: Pick<LoopExecutionDeps, "refs" | "chain">,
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
  const lens = refs.lenses.find((entry) => entry.chainId === market.chainId)?.lens as Address | undefined
  const [debt, fees] = await Promise.all([
    readDebt(chain, chainRefs.account, market.debt.reserveId),
    lens
      ? (
          chain.readContract({
            address: lens,
            abi: LENS_FEES_ABI,
            functionName: "getAccountFees",
            args: [wallet as Address, BigInt(market.marketId)],
          }) as Promise<readonly { positionKey: Hex; supported: boolean; amounts: readonly bigint[] }[]>
        ).catch(() => null)
      : Promise.resolve(null),
  ])
  const own = fees?.find((view) => view.supported && lower(view.positionKey) === lower(position.positionKey))
  return {
    lpVault: chainRefs.lpVault,
    live: {
      ...(own ? { uncollected: [String(own.amounts[0] ?? 0n), String(own.amounts[1] ?? 0n)] as [string, string] } : {}),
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
      }
    }
  }
  return null
}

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
 * Sends the reviewed call with its fee leg the way every app action goes (fee-batch.ts): one atomic batch when the
 * wallet supports it (the fee dropped if its transfer would revert), otherwise the call alone without the fee.
 */
async function sendReviewed(
  deps: LoopExecutionDeps,
  intent: LoopIntent,
  reviewed: LoopReviewedCall,
  chain: LoopChain,
  wallet: LoopWallet,
): Promise<{ hash: string; failed: boolean; feeIncluded: boolean }> {
  const call = { to: reviewed.to, data: reviewed.data }
  const recorder = deps.recordIntent ?? recordSubmittedIntent
  const record = (kind: string, hash: Hex | null) =>
    recordSentHashes(recorder, { chainId: reviewed.chainId, wallet: wallet.account, kind, hashes: [hash] })
  const fee = reviewed.fee
  const recipient = deps
    .refs(intent.walletId)
    ?.feeRecipients?.find((entry) => entry.chainId === reviewed.chainId)?.recipient
  const batchChain = chain.batch?.()
  if (
    !fee ||
    fee.amount <= 0n ||
    !isFeeAction(fee.action) ||
    !recipient ||
    !batchChain ||
    !wallet.supportsAtomicBatch ||
    !wallet.sendCalls ||
    !wallet.waitForCalls
  ) {
    const hash = await wallet.sendTransaction(call)
    record(intent.actionType, hash)
    return { hash, failed: false, feeIncluded: false }
  }
  const feeAction = fee.action
  const batch = await buildActionBatch({
    action: feeAction,
    account: wallet.account,
    calls: [call],
    quote: { feeAmount: fee.amount },
    feeToken: fee.token,
    chain: { ...batchChain, readFeeRecipient: async () => recipient as Address },
  })
  const sent = await sendActionBatch(
    feeAction,
    batch,
    {
      supportsAtomicBatch: wallet.supportsAtomicBatch,
      sendCalls: wallet.sendCalls,
      sendTransaction: wallet.sendTransaction,
    },
    undefined,
    (hash, kind) => record(kind, hash),
  )
  if (sent.kind === "batch") {
    const receipt = await wallet.waitForCalls(sent.id)
    record(feeAction, receipt.hash)
    return {
      hash: receipt.hash ?? "",
      failed: receipt.status !== "success" || !receipt.hash,
      feeIncluded: sent.feeIncluded,
    }
  }
  return { hash: sent.hashes.at(-1) ?? "", failed: false, feeIncluded: false }
}

/**
 * Sends exactly the reviewed call. Before signing it checks the deadline against the chain's latest block and
 * simulates the same bytes from the wallet; either failing means the quote expired and the LP reviews a new one.
 * Resolves with a failed result (never throws) for anything the chain or the wallet refuses.
 */
export async function executeLoopReviewed(
  deps: LoopExecutionDeps,
  intent: LoopIntent,
  reviewed: LoopReviewedCall,
): Promise<LoopTransactionResult> {
  const chain = deps.chain(reviewed.chainId)
  if (!chain) return result(deps, intent, "failed", "", { error: "This network is unavailable." })
  try {
    const wallet = await deps.wallet(reviewed.chainId)
    if (!wallet || lower(wallet.account) !== lower(intent.walletId)) {
      return result(deps, intent, "failed", "", {
        chainId: reviewed.chainId,
        error: "Connect the selected wallet on this network.",
      })
    }
    const latest = Number(await chain.latestBlockTimestamp())
    if (latest + LOOP_SEND_MARGIN_SECONDS >= reviewed.deadline) throw new LoopQuoteExpiredError()
    const check = await chain.call({ account: wallet.account, to: reviewed.to, data: reviewed.data })
    if (!check.ok) throw new LoopQuoteExpiredError()
    const sentHash = await sendReviewed(deps, intent, reviewed, chain, wallet)
    if (sentHash.failed) {
      return result(deps, intent, "failed", sentHash.hash, {
        chainId: reviewed.chainId,
        error: "The transaction reverted.",
      })
    }
    const hash = sentHash.hash as Hex
    const receipt = await chain.waitForReceipt(hash)
    if (receipt.status !== "success") {
      return result(deps, intent, "failed", hash, { chainId: reviewed.chainId, error: "The transaction reverted." })
    }
    deps.onConfirmed?.()
    const totals = parseLoopReceiptTotals(receipt.logs, reviewed.executor)
    return result(deps, intent, "success", hash, {
      chainId: reviewed.chainId,
      feeIncluded: sentHash.feeIncluded,
      ...(totals ? { totals } : {}),
    })
  } catch (error) {
    if (error instanceof LoopQuoteExpiredError) {
      return result(deps, intent, "failed", "", { chainId: reviewed.chainId, error: "Quote expired", expired: true })
    }
    if (isUserRejection(error))
      return result(deps, intent, "failed", "", { chainId: reviewed.chainId, error: "You rejected the transaction." })
    return result(deps, intent, "failed", "", { chainId: reviewed.chainId, error: "The transaction failed." })
  }
}

/** Health factor (WAD) as a number, null when no debt remains. */
export function loopHealthFactorFromWad(wad: bigint) {
  return wad >= maxUint256 / 2n || wad === 0n ? null : Number((wad * 1_000n) / WAD) / 1_000
}
