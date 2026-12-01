/**
 * The Loop quote: plans `Step[]` and `Limits` for AaveAdapter.loop() (and the unwind amounts for Deleverage and
 * Close) from what the chain reports about one pledged Uniswap v4 NFT:
 *
 * - the NFT's ticks and liquidity, and the USD credit Avana gives it (the account's collateral value, this NFT's share);
 * - the pool's current sqrt price and the LP fee the hook would charge this swap (`quoteFee`);
 * - the account's debt and collateral factor (Aave V4 values health as collateral × CF / debt);
 * - the target leverage and the market's minimum health factor.
 *
 * Every step borrows only what the account can carry at that step (collateral credit before the step's top-up), swaps
 * the part of the loan the NFT's token ratio needs into the other token, and tops the same NFT up. At most eight
 * steps; a target that needs more is refused rather than silently lowered.
 *
 * The quote is arithmetic on chain reads. The chain then simulates it with loose minimums and the minimums are
 * tightened to the simulated result (see `tightenLoopQuote`), so the amounts the LP signs are the chain's own.
 */

export const LOOP_MAX_STEPS = 8
export const MIN_SQRT_PRICE = 4295128739n
export const MAX_SQRT_PRICE = 1461446703485210103287273052203988822378723970342n
/** Fraction of the step's borrowing room a step uses, so rounding and accrued interest never trip the HF check. */
export const LOOP_STEP_CAPACITY_USE = 0.995
/** Default slippage on swap output, liquidity and health factor (bps). */
export const LOOP_DEFAULT_SLIPPAGE_BPS = 50
/** Added to the simulated final debt for interest accrued before the transaction lands (bps). */
export const LOOP_INTEREST_BUFFER_BPS = 10
/** Seconds a reviewed quote stays valid on chain. */
export const LOOP_QUOTE_TTL_SECONDS = 600
const WAD = 10n ** 18n
const Q96 = 2 ** 96
const PIPS = 1_000_000

/** One `Step` of AaveAdapter.loop(), as the ABI takes it. */
export type LoopStep = {
  borrowAmount: bigint
  swapAmount: bigint
  minSwapOut: bigint
  sqrtPriceLimitX96: bigint
  minLiquidityAdded: bigint
}

/** `Limits` of AaveAdapter.loop(). `deadline` is a uint48, which viem types as a number. */
export type LoopLimits = {
  maxFinalDebt: bigint
  minHealthFactor: bigint
  minTotalLiquidityAdded: bigint
  deadline: number
}

/** A planned step with the quote's own estimates, kept for tightening after the simulation. */
export type PlannedLoopStep = LoopStep & { estSwapOut: bigint; estLiquidityAdded: bigint }

export type LoopPositionInput = {
  liquidity: bigint
  tickLower: number
  tickUpper: number
  /** USD credit Avana gives the NFT. */
  collateralValueUsd: number
  /** USD of the account's debt in the loop's debt reserve. */
  debtValueUsd: number
  /** Raw debt in debt-token base units, interest included. */
  debtUnits: bigint
  /** Health weight (0..1): health factor = value × weight / debt. */
  collateralFactor: number
  /** Borrowing limit (0..1) a draw may not exceed: debt ≤ value × factor. Defaults to the health weight. */
  borrowCollateralFactor?: number
}

export type LoopPoolInput = {
  sqrtPriceX96: bigint
  /** LP fee in pips (1e-6) the hook would charge the loop's swap direction. */
  feePips: number
  debtIsToken0: boolean
  debtDecimals: number
  otherDecimals: number
}

export type LoopPricesInput = { debtUsd: number; otherUsd: number }

export type LoopQuoteSide = {
  collateralValueUsd: number
  debtValueUsd: number
  leverage: number
  healthFactor: number | null
  liquidity: bigint
}

export type LoopQuote = {
  kind: "loop"
  steps: PlannedLoopStep[]
  totals: {
    borrowed: bigint
    swappedIn: bigint
    estSwappedOut: bigint
    estLiquidityAdded: bigint
    borrowedUsd: number
  }
  before: LoopQuoteSide
  after: LoopQuoteSide
  /** One-time costs of this execution: the loop's own swap fees. */
  costs: { swapFeesUsd: number }
  zeroForOne: boolean
  reachedTarget: boolean
  errors: string[]
  warnings: string[]
}

/** `Unwind` of AaveAdapter.deleverage() and close(), as the ABI takes it. */
export type LoopUnwindParams = {
  repayAmount: bigint
  liquidity: bigint
  amount0Min: bigint
  amount1Min: bigint
  minSwapOut: bigint
  sqrtPriceLimitX96: bigint
  maxFinalDebt: bigint
  minHealthFactor: bigint
  deadline: number
}

/**
 * An unwind plan. The adapter repays `repayAmount` first with a flash loan, removes `liquidityToRemove`, swaps all of
 * the other token removed into the debt token and pays the loan and its premium back; proceeds left over repay more
 * debt. Close repays the whole debt and releases the NFT with its remaining liquidity to the wallet.
 */
export type UnwindQuote = {
  kind: "deleverage" | "close"
  /** NFT liquidity removed. */
  liquidityToRemove: bigint
  /** Expected token amounts out of the NFT (pool order). */
  estAmount0: bigint
  estAmount1: bigint
  /** Other-token amount swapped to the debt token (all of the other token removed). */
  swapAmount: bigint
  estSwapOut: bigint
  /** Debt-token units the flash loan repays up front (the whole debt for Close). */
  repayAmount: bigint
  /** Debt units expected afterwards. */
  estFinalDebt: bigint
  flashPremiumBps: number
  before: LoopQuoteSide
  after: LoopQuoteSide
  /** USD back to the wallet: leftover tokens, and for Close the NFT's remaining liquidity. */
  estReturnedUsd: number
  /** USD of debt repaid in all. */
  estRepaidUsd: number
  /** One-time costs: the unwind swap's LP fee and the flash loan's premium. */
  costs: { swapFeesUsd: number; flashPremiumUsd: number }
  /** Direction of the unwind swap (other token → debt token). */
  zeroForOne: boolean
  errors: string[]
  warnings: string[]
}

const sqrtAtTick = (tick: number) => Math.pow(1.0001, tick / 2)

/** Token amounts (base units) of one unit of liquidity at the current price. */
export function amountsPerLiquidity(sqrtPrice: number, tickLower: number, tickUpper: number) {
  const sa = sqrtAtTick(tickLower)
  const sb = sqrtAtTick(tickUpper)
  if (sqrtPrice <= sa) return { amount0: 1 / sa - 1 / sb, amount1: 0 }
  if (sqrtPrice >= sb) return { amount0: 0, amount1: sb - sa }
  return { amount0: 1 / sqrtPrice - 1 / sb, amount1: sqrtPrice - sa }
}

/** Liquidity bought by token amounts (base units) at the current price, as v4 LiquidityAmounts computes it. */
export function liquidityForAmounts(
  sqrtPrice: number,
  tickLower: number,
  tickUpper: number,
  amount0: number,
  amount1: number,
) {
  const sa = sqrtAtTick(tickLower)
  const sb = sqrtAtTick(tickUpper)
  if (sqrtPrice <= sa) return (amount0 * sa * sb) / (sb - sa)
  if (sqrtPrice >= sb) return amount1 / (sb - sa)
  const l0 = (amount0 * sqrtPrice * sb) / (sb - sqrtPrice)
  const l1 = amount1 / (sqrtPrice - sa)
  return Math.min(l0, l1)
}

export function sqrtPriceOf(sqrtPriceX96: bigint) {
  return Number(sqrtPriceX96) / Q96
}

/** The price limit `slippageBps` away from `sqrtPriceX96` in the swap's direction, inside the v4 bounds. */
export function sqrtPriceLimit(sqrtPriceX96: bigint, zeroForOne: boolean, slippageBps: number) {
  const factor = Math.sqrt(zeroForOne ? 1 - slippageBps / 10_000 : 1 + slippageBps / 10_000)
  const scaled = (sqrtPriceX96 * BigInt(Math.round(factor * 1e9))) / 1_000_000_000n
  if (scaled <= MIN_SQRT_PRICE) return MIN_SQRT_PRICE + 1n
  if (scaled >= MAX_SQRT_PRICE) return MAX_SQRT_PRICE - 1n
  return scaled
}

export function healthFactorOf(collateralValueUsd: number, collateralFactor: number, debtValueUsd: number) {
  if (!(debtValueUsd > 0)) return null
  return (collateralValueUsd * collateralFactor) / debtValueUsd
}

export function leverageOf(collateralValueUsd: number, debtValueUsd: number) {
  if (!(collateralValueUsd > 0)) return 1
  const equity = collateralValueUsd - Math.max(0, debtValueUsd)
  return equity <= 0 ? Number.POSITIVE_INFINITY : collateralValueUsd / equity
}

const toUnits = (amount: number, decimals: number) =>
  amount > 0 && Number.isFinite(amount)
    ? BigInt(Math.floor(amount * 10 ** Math.min(decimals, 18))) * 10n ** BigInt(Math.max(0, decimals - 18))
    : 0n
const fromUnits = (units: bigint, decimals: number) => Number(units) / 10 ** decimals

/** Raw pool price (token1 base units per token0 base unit). */
const rawPrice = (sqrtPrice: number) => sqrtPrice * sqrtPrice

/**
 * Swap split of one borrowed amount: how much of it (debt base units) goes through the pool so the remainder and the
 * swap output match the NFT's token ratio at the current price. Out of range, the NFT holds one token only, so the
 * split is all or nothing (the contract allows `swapAmount == 0` and `swapAmount == borrowAmount`).
 */
export function swapShare(sqrtPrice: number, tickLower: number, tickUpper: number, debtIsToken0: boolean) {
  const { amount0, amount1 } = amountsPerLiquidity(sqrtPrice, tickLower, tickUpper)
  const value0 = amount0 * rawPrice(sqrtPrice)
  const total = value0 + amount1
  if (!(total > 0)) return 0
  const share0 = value0 / total
  return debtIsToken0 ? 1 - share0 : share0
}

/** Expected swap output (base units) of `swapIn` debt units, after the LP fee, at the current price. */
export function estimateSwapOut(swapIn: bigint, sqrtPrice: number, feePips: number, debtIsToken0: boolean) {
  if (swapIn <= 0n) return 0n
  const price = rawPrice(sqrtPrice)
  const gross = debtIsToken0 ? Number(swapIn) * price : Number(swapIn) / price
  const net = gross * (1 - feePips / PIPS)
  return net > 0 && Number.isFinite(net) ? BigInt(Math.floor(net)) : 0n
}

type GrowInputs = {
  position: LoopPositionInput
  pool: LoopPoolInput
  prices: LoopPricesInput
  targetLeverage: number
  /** The market's minimum health factor a step may leave (e.g. 1.05). */
  minHealthFactor: number
  maxLeverage: number
  slippageBps?: number
  maxSteps?: number
}

function side(position: LoopPositionInput, value: number, debt: number, liquidity: bigint): LoopQuoteSide {
  return {
    collateralValueUsd: value,
    debtValueUsd: debt,
    leverage: leverageOf(value, debt),
    healthFactor: healthFactorOf(value, position.collateralFactor, debt),
    liquidity,
  }
}

/** Plans a loop toward `targetLeverage` on one NFT. Pure: the same reads give the same steps. */
export function quoteLoop(input: GrowInputs): LoopQuote {
  const { position, pool, prices } = input
  const slippageBps = input.slippageBps ?? LOOP_DEFAULT_SLIPPAGE_BPS
  const maxSteps = Math.min(LOOP_MAX_STEPS, Math.max(1, input.maxSteps ?? LOOP_MAX_STEPS))
  const errors: string[] = []
  const warnings: string[] = []
  const zeroForOne = pool.debtIsToken0
  const sqrtPrice = sqrtPriceOf(pool.sqrtPriceX96)
  const before = side(position, position.collateralValueUsd, position.debtValueUsd, position.liquidity)
  const empty: LoopQuote = {
    kind: "loop",
    steps: [],
    totals: { borrowed: 0n, swappedIn: 0n, estSwappedOut: 0n, estLiquidityAdded: 0n, borrowedUsd: 0 },
    before,
    after: before,
    costs: { swapFeesUsd: 0 },
    zeroForOne,
    reachedTarget: false,
    errors,
    warnings,
  }

  if (!(prices.debtUsd > 0) || !(prices.otherUsd > 0)) {
    errors.push("Prices for this pool are unavailable. Try again shortly.")
    return empty
  }
  if (position.liquidity <= 0n || !(position.collateralValueUsd > 0)) {
    errors.push("This position has no liquidity to loop.")
    return empty
  }
  if (!(sqrtPrice > 0)) {
    errors.push("The pool price is unavailable. Try again shortly.")
    return empty
  }
  if (input.targetLeverage > input.maxLeverage + 1e-9) {
    errors.push("This leverage is above the market's maximum.")
    return empty
  }
  if (input.targetLeverage <= before.leverage + 1e-6) {
    errors.push("Choose a leverage above the position's current leverage.")
    return empty
  }

  const creditPerLiquidity = position.collateralValueUsd / Number(position.liquidity)
  const share = swapShare(sqrtPrice, position.tickLower, position.tickUpper, pool.debtIsToken0)
  const debtUnitUsd = prices.debtUsd / 10 ** pool.debtDecimals
  const targetDebtRatio = 1 - 1 / input.targetLeverage

  // Credit retained per USD borrowed, from one probe unit through the same swap and top-up math.
  const probeUnits = 10n ** BigInt(pool.debtDecimals) * 1_000n
  const probeSwap = BigInt(Math.floor(Number(probeUnits) * share))
  const probeOut = estimateSwapOut(probeSwap, sqrtPrice, pool.feePips, pool.debtIsToken0)
  const probeKeep = Number(probeUnits - probeSwap)
  const probeLiquidity = pool.debtIsToken0
    ? liquidityForAmounts(sqrtPrice, position.tickLower, position.tickUpper, probeKeep, Number(probeOut))
    : liquidityForAmounts(sqrtPrice, position.tickLower, position.tickUpper, Number(probeOut), probeKeep)
  const retained = (probeLiquidity * creditPerLiquidity) / (Number(probeUnits) * debtUnitUsd)
  if (!(retained > 0) || !Number.isFinite(retained)) {
    errors.push("This position cannot take a top-up at the current price.")
    return empty
  }

  let value = position.collateralValueUsd
  let debt = position.debtValueUsd
  let liquidity = position.liquidity
  const steps: PlannedLoopStep[] = []
  const tolerance = Math.max(0.01, value * 1e-6)
  let remainingUsd = 0
  let swapFeesUsd = 0

  for (let index = 0; index < maxSteps; index++) {
    remainingUsd = (targetDebtRatio * value - debt) / (1 - targetDebtRatio * retained)
    if (!(remainingUsd > tolerance)) {
      remainingUsd = 0
      break
    }
    // Each draw stays within both the market's borrowing limit and its minimum health factor, at the collateral the
    // step starts with (the top-up lands after the borrow).
    const byHealth = (value * position.collateralFactor) / input.minHealthFactor
    const byLimit = value * (position.borrowCollateralFactor ?? position.collateralFactor)
    const capacityUsd = (Math.min(byHealth, byLimit) - debt) * LOOP_STEP_CAPACITY_USE
    if (!(capacityUsd > tolerance)) break
    const stepUsd = Math.min(remainingUsd, capacityUsd)
    const borrowAmount = BigInt(Math.floor(stepUsd / debtUnitUsd))
    if (borrowAmount <= 0n) break
    const swapAmount =
      share >= 1 - 1e-9 ? borrowAmount : share <= 1e-9 ? 0n : BigInt(Math.floor(Number(borrowAmount) * share))
    const estSwapOut = estimateSwapOut(swapAmount, sqrtPrice, pool.feePips, pool.debtIsToken0)
    const keep = Number(borrowAmount - swapAmount)
    const added = pool.debtIsToken0
      ? liquidityForAmounts(sqrtPrice, position.tickLower, position.tickUpper, keep, Number(estSwapOut))
      : liquidityForAmounts(sqrtPrice, position.tickLower, position.tickUpper, Number(estSwapOut), keep)
    const estLiquidityAdded = added > 0 && Number.isFinite(added) ? BigInt(Math.floor(added)) : 0n
    if (estLiquidityAdded <= 0n) break
    swapFeesUsd += Number(swapAmount) * debtUnitUsd * (pool.feePips / PIPS)
    value += Number(estLiquidityAdded) * creditPerLiquidity
    debt += Number(borrowAmount) * debtUnitUsd
    liquidity += estLiquidityAdded
    steps.push({
      borrowAmount,
      swapAmount,
      // Loose until the chain simulates the plan; `tightenLoopQuote` sets the signed minimums.
      minSwapOut: swapAmount > 0n ? 1n : 0n,
      // The contract takes a price limit exactly when the step swaps.
      sqrtPriceLimitX96: swapAmount > 0n ? sqrtPriceLimit(pool.sqrtPriceX96, zeroForOne, slippageBps) : 0n,
      minLiquidityAdded: 1n,
      estSwapOut,
      estLiquidityAdded,
    })
    remainingUsd = (targetDebtRatio * value - debt) / (1 - targetDebtRatio * retained)
  }

  const reachedTarget = steps.length > 0 && !(remainingUsd > tolerance)
  if (steps.length === 0) {
    errors.push("This position has no borrowing room left at the market's minimum health factor.")
  } else if (!reachedTarget) {
    errors.push("This leverage needs more than 8 loop steps. Lower the target.")
  }
  const after = side(position, value, debt, liquidity)
  if (after.healthFactor != null && after.healthFactor < input.minHealthFactor) {
    errors.push("This leverage leaves the health factor below the market's minimum.")
  }
  if (share > 0 && share < 1 && pool.feePips > 3_000) {
    warnings.push("The pool's current swap fee is high. Waiting can lower the loop's cost.")
  }

  const totals = steps.reduce(
    (sum, step) => ({
      borrowed: sum.borrowed + step.borrowAmount,
      swappedIn: sum.swappedIn + step.swapAmount,
      estSwappedOut: sum.estSwappedOut + step.estSwapOut,
      estLiquidityAdded: sum.estLiquidityAdded + step.estLiquidityAdded,
      borrowedUsd: sum.borrowedUsd + Number(step.borrowAmount) * debtUnitUsd,
    }),
    { borrowed: 0n, swappedIn: 0n, estSwappedOut: 0n, estLiquidityAdded: 0n, borrowedUsd: 0 },
  )

  return {
    kind: "loop",
    steps,
    totals,
    before,
    after,
    costs: { swapFeesUsd },
    zeroForOne,
    reachedTarget,
    errors,
    warnings,
  }
}

/** What the chain reported for the loose plan: `LoopExecuted`'s totals. */
export type SimulatedLoopTotals = {
  liquidityAdded: bigint
  finalDebt: bigint
  healthFactor: bigint
  swappedOut?: bigint
}

const applyBps = (value: bigint, bps: number) => (value * BigInt(10_000 - bps)) / 10_000n
const scale = (value: bigint, num: bigint, den: bigint) => (den > 0n && num < den ? (value * num) / den : value)

/** Loose limits for the first simulation: only the market floor and the deadline bind. */
export function looseLoopLimits(minHealthFactor: number, deadline: number): LoopLimits {
  return {
    maxFinalDebt: 2n ** 256n - 1n,
    minHealthFactor: healthFactorWad(minHealthFactor),
    minTotalLiquidityAdded: 1n,
    deadline,
  }
}

export function healthFactorWad(value: number) {
  return BigInt(Math.floor(value * 1e6)) * (WAD / 1_000_000n)
}

/**
 * The signed plan: each step's minimums at the quote's estimate scaled down to what the chain simulated, less
 * slippage; the total liquidity and health factor at the simulated values less slippage (never under the market
 * floor); the final debt at the simulated value plus an interest buffer.
 */
export function tightenLoopQuote(
  quote: Pick<LoopQuote, "steps" | "totals">,
  simulated: SimulatedLoopTotals,
  options: { slippageBps?: number; interestBufferBps?: number; minHealthFactor: number; deadline: number },
): { steps: LoopStep[]; limits: LoopLimits } {
  const slippageBps = options.slippageBps ?? LOOP_DEFAULT_SLIPPAGE_BPS
  const buffer = BigInt(options.interestBufferBps ?? LOOP_INTEREST_BUFFER_BPS)
  const swappedOut = simulated.swappedOut ?? quote.totals.estSwappedOut
  const steps = quote.steps.map((step) => {
    const minSwapOut =
      step.swapAmount > 0n ? applyBps(scale(step.estSwapOut, swappedOut, quote.totals.estSwappedOut), slippageBps) : 0n
    const minLiquidityAdded = applyBps(
      scale(step.estLiquidityAdded, simulated.liquidityAdded, quote.totals.estLiquidityAdded),
      slippageBps,
    )
    return {
      borrowAmount: step.borrowAmount,
      swapAmount: step.swapAmount,
      minSwapOut: step.swapAmount > 0n && minSwapOut <= 0n ? 1n : minSwapOut,
      sqrtPriceLimitX96: step.sqrtPriceLimitX96,
      minLiquidityAdded: minLiquidityAdded > 0n ? minLiquidityAdded : 1n,
    }
  })
  const floor = healthFactorWad(options.minHealthFactor)
  const hf = applyBps(simulated.healthFactor, slippageBps)
  return {
    steps,
    limits: {
      maxFinalDebt: simulated.finalDebt + (simulated.finalDebt * buffer + 9_999n) / 10_000n,
      minHealthFactor: hf > floor ? hf : floor,
      minTotalLiquidityAdded: applyBps(simulated.liquidityAdded, slippageBps) || 1n,
      deadline: options.deadline,
    },
  }
}

/** Default Aave V3 flash-loan premium (bps) when the pool's own figure is not read. */
export const LOOP_DEFAULT_FLASH_PREMIUM_BPS = 5

type UnwindInputs = {
  kind: "deleverage" | "close"
  position: LoopPositionInput
  pool: LoopPoolInput
  prices: LoopPricesInput
  /** Deleverage only. */
  targetLeverage?: number
  minHealthFactor: number
  slippageBps?: number
  /** The flash pool's premium (bps), `FLASHLOAN_PREMIUM_TOTAL`. */
  flashPremiumBps?: number
  /**
   * Close only: USD credit of the account's other NFTs in the market. Zero when this NFT is the only one: Close then
   * repays all of the debt (`type(uint256).max`); otherwise it repays only what releasing this NFT needs.
   */
  otherCollateralUsd?: number
  /** Close only: the account's whole debt (USD), which the remaining NFTs must carry. */
  accountDebtUsd?: number
}

/** `repayAmount` that repays all of the reserve's debt. */
export const REPAY_ALL = 2n ** 256n - 1n

/**
 * Plans an unwind. The flash loan repays `repayAmount` first; removing liquidity and swapping its other-token leg
 * must then cover the loan and its premium, and what is left repays more debt, so in all the debt falls by the
 * proceeds less the premium. Deleverage removes the share of liquidity that lands on the target leverage; Close
 * removes what covers the whole debt and its premium and releases the NFT with the rest.
 */
export function quoteUnwind(input: UnwindInputs): UnwindQuote {
  const { position, pool, prices } = input
  const slippageBps = input.slippageBps ?? LOOP_DEFAULT_SLIPPAGE_BPS
  const premiumBps = input.flashPremiumBps ?? LOOP_DEFAULT_FLASH_PREMIUM_BPS
  const errors: string[] = []
  const warnings: string[] = []
  const zeroForOne = !pool.debtIsToken0 // the other token is sold for the debt token
  const sqrtPrice = sqrtPriceOf(pool.sqrtPriceX96)
  const before = side(position, position.collateralValueUsd, position.debtValueUsd, position.liquidity)
  const base: UnwindQuote = {
    kind: input.kind,
    liquidityToRemove: 0n,
    estAmount0: 0n,
    estAmount1: 0n,
    swapAmount: 0n,
    estSwapOut: 0n,
    repayAmount: 0n,
    estFinalDebt: position.debtUnits,
    flashPremiumBps: premiumBps,
    before,
    after: before,
    estReturnedUsd: 0,
    estRepaidUsd: 0,
    costs: { swapFeesUsd: 0, flashPremiumUsd: 0 },
    zeroForOne,
    errors,
    warnings,
  }
  if (!(prices.debtUsd > 0) || !(prices.otherUsd > 0) || !(sqrtPrice > 0)) {
    errors.push("Prices for this pool are unavailable. Try again shortly.")
    return base
  }
  if (position.liquidity <= 0n || !(position.collateralValueUsd > 0)) {
    errors.push("This position has no liquidity to unwind.")
    return base
  }
  if (!(position.debtValueUsd > 0) || position.debtUnits <= 0n) {
    errors.push("This position has no debt to repay.")
    return base
  }

  const debtUnitUsd = prices.debtUsd / 10 ** pool.debtDecimals
  const per = amountsPerLiquidity(sqrtPrice, position.tickLower, position.tickUpper)
  const otherPer = pool.debtIsToken0 ? per.amount1 : per.amount0
  const debtPer = pool.debtIsToken0 ? per.amount0 : per.amount1
  const price = rawPrice(sqrtPrice)
  // Debt-token units one unit of liquidity yields once its other-token leg is swapped (after the LP fee).
  const otherAsDebt = (pool.debtIsToken0 ? otherPer / price : otherPer * price) * (1 - pool.feePips / PIPS)
  const proceedsPerLiquidity = debtPer + otherAsDebt
  const creditPerLiquidity = position.collateralValueUsd / Number(position.liquidity)
  if (!(proceedsPerLiquidity > 0)) {
    errors.push("This position cannot be unwound at the current price.")
    return base
  }
  const premium = premiumBps / 10_000
  const closing = input.kind === "close"
  const debtUnits = Number(position.debtUnits)

  const otherCollateralUsd = Math.max(0, input.otherCollateralUsd ?? 0)
  const sharedDebt = closing && otherCollateralUsd > 0
  // Shared account: repay only what keeps the other NFTs above the floor once this one is released.
  const closeRepayUnits = sharedDebt
    ? Math.max(
        1,
        Math.ceil(
          ((input.accountDebtUsd ?? position.debtValueUsd) -
            ((otherCollateralUsd * position.collateralFactor) / input.minHealthFactor) * LOOP_STEP_CAPACITY_USE) /
            debtUnitUsd,
        ),
      )
    : debtUnits
  if (closing && sharedDebt) {
    warnings.push(
      "This account's debt is shared across its NFTs in this market. Close repays only what releasing this NFT needs.",
    )
  }

  let liquidityToRemove: bigint
  if (closing) {
    // Enough to repay the debt Close settles and the flash premium, with room for slippage and interest.
    const need =
      Math.min(debtUnits, closeRepayUnits) * (1 + premium) * (1 + (slippageBps + LOOP_INTEREST_BUFFER_BPS) / 10_000)
    const share = need / (proceedsPerLiquidity * Number(position.liquidity))
    if (share > 1) {
      errors.push("The position's liquidity does not cover its debt at the current price.")
      return base
    }
    liquidityToRemove = BigInt(Math.ceil(Number(position.liquidity) * share))
    if (liquidityToRemove > position.liquidity) liquidityToRemove = position.liquidity
  } else {
    const target = input.targetLeverage ?? 1
    if (target >= before.leverage - 1e-6) {
      errors.push("Choose a leverage below the position's current leverage.")
      return base
    }
    const ratio = 1 - 1 / target
    // Debt repaid per USD of credit removed, after the swap fee and the flash premium.
    const h = ((proceedsPerLiquidity * debtUnitUsd) / creditPerLiquidity) * (1 - premium)
    const fraction =
      (ratio * position.collateralValueUsd - position.debtValueUsd) / (position.collateralValueUsd * (ratio - h))
    if (!(fraction > 0) || fraction >= 1) {
      errors.push("This target needs a full close. Use Close instead.")
      return base
    }
    liquidityToRemove = BigInt(Math.floor(Number(position.liquidity) * fraction))
  }
  if (liquidityToRemove <= 0n) {
    errors.push("This change is too small to unwind.")
    return base
  }

  const removed = Number(liquidityToRemove)
  const estAmount0 = BigInt(Math.floor(per.amount0 * removed))
  const estAmount1 = BigInt(Math.floor(per.amount1 * removed))
  const swapAmount = pool.debtIsToken0 ? estAmount1 : estAmount0
  const estSwapOut = estimateSwapOut(swapAmount, sqrtPrice, pool.feePips, !pool.debtIsToken0)
  const proceeds = Number((pool.debtIsToken0 ? estAmount0 : estAmount1) + estSwapOut)
  const swapFeesUsd =
    (Number(swapAmount) / (pool.debtIsToken0 ? price : 1 / price)) * debtUnitUsd * (pool.feePips / PIPS)
  // Flash-repay what the proceeds cover even at full slippage; the rest of the proceeds repay after the loan.
  const coverable = (proceeds * (1 - slippageBps / 10_000)) / (1 + premium)
  const closeRepay = Math.min(debtUnits, closeRepayUnits)
  const repayAmount = closing
    ? sharedDebt
      ? BigInt(closeRepay)
      : REPAY_ALL
    : BigInt(Math.floor(Math.min(debtUnits, coverable)))
  const premiumUnits = (closing ? closeRepay : Number(repayAmount)) * premium
  // Close repays exactly its amount; a deleverage repays the leftover proceeds too.
  const repaidUnits = closing ? closeRepay : Math.min(debtUnits, proceeds - premiumUnits)
  const estFinalDebt = closing
    ? BigInt(Math.max(0, Math.ceil(debtUnits - closeRepay)))
    : BigInt(Math.max(0, Math.ceil(debtUnits - repaidUnits)))
  const leftoverUnits = Math.max(0, proceeds - premiumUnits - repaidUnits)
  const remainingValue = Math.max(0, position.collateralValueUsd - removed * creditPerLiquidity)
  const after = closing
    ? side(position, 0, Number(estFinalDebt) * debtUnitUsd, 0n)
    : side(position, remainingValue, Number(estFinalDebt) * debtUnitUsd, position.liquidity - liquidityToRemove)
  if (!closing && after.healthFactor != null && after.healthFactor < input.minHealthFactor) {
    errors.push("This deleverage leaves the health factor below the market's minimum.")
  }
  return {
    ...base,
    liquidityToRemove,
    estAmount0,
    estAmount1,
    swapAmount,
    estSwapOut,
    repayAmount,
    estFinalDebt,
    after,
    estRepaidUsd: repaidUnits * debtUnitUsd,
    estReturnedUsd: closing ? remainingValue + leftoverUnits * debtUnitUsd : 0,
    costs: { swapFeesUsd, flashPremiumUsd: premiumUnits * debtUnitUsd },
  }
}

/** Loose unwind parameters for the first simulation: only the market floor and the deadline bind. */
export function looseUnwindParams(
  quote: UnwindQuote,
  pool: Pick<LoopPoolInput, "sqrtPriceX96">,
  minHealthFactor: number,
  deadline: number,
  slippageBps = LOOP_DEFAULT_SLIPPAGE_BPS,
): LoopUnwindParams {
  const swaps = quote.swapAmount > 0n
  return {
    repayAmount: quote.repayAmount,
    liquidity: quote.liquidityToRemove,
    amount0Min: 0n,
    amount1Min: 0n,
    minSwapOut: swaps ? 1n : 0n,
    sqrtPriceLimitX96: swaps ? sqrtPriceLimit(pool.sqrtPriceX96, quote.zeroForOne, slippageBps) : 0n,
    maxFinalDebt: quote.kind === "close" && quote.repayAmount === REPAY_ALL ? 0n : 2n ** 256n - 1n,
    minHealthFactor: healthFactorWad(Math.max(1, minHealthFactor)),
    deadline,
  }
}

/** What the chain reported for the loose unwind: `UnwindExecuted`'s totals. */
export type SimulatedUnwindTotals = {
  swappedIn: bigint
  swappedOut: bigint
  finalDebt: bigint
  healthFactor: bigint
}

/**
 * The signed unwind: amounts out of the NFT and the swap output at the simulated values less slippage, the final debt
 * at the simulated value plus an interest buffer (zero when Close repays all), the health factor less slippage (never under the
 * market floor).
 */
export function tightenUnwindParams(
  quote: UnwindQuote,
  loose: LoopUnwindParams,
  simulated: SimulatedUnwindTotals,
  options: { slippageBps?: number; interestBufferBps?: number; minHealthFactor: number; debtIsToken0: boolean },
): LoopUnwindParams {
  const slippageBps = options.slippageBps ?? LOOP_DEFAULT_SLIPPAGE_BPS
  const buffer = BigInt(options.interestBufferBps ?? LOOP_INTEREST_BUFFER_BPS)
  // All of the other token removed is swapped, so the simulation's swap input is its amount out of the NFT.
  const otherMin = applyBps(simulated.swappedIn, slippageBps)
  const debtLeg = options.debtIsToken0 ? quote.estAmount0 : quote.estAmount1
  const debtMin = applyBps(debtLeg, slippageBps)
  const floor = healthFactorWad(Math.max(1, options.minHealthFactor))
  const hf = applyBps(simulated.healthFactor, slippageBps)
  const closing = quote.kind === "close"
  return {
    ...loose,
    amount0Min: options.debtIsToken0 ? debtMin : otherMin,
    amount1Min: options.debtIsToken0 ? otherMin : debtMin,
    minSwapOut: loose.minSwapOut > 0n ? applyBps(simulated.swappedOut, slippageBps) || 1n : 0n,
    maxFinalDebt:
      closing && quote.repayAmount === REPAY_ALL
        ? 0n
        : simulated.finalDebt + (simulated.finalDebt * buffer + 9_999n) / 10_000n,
    minHealthFactor: closing ? floor : hf > floor ? hf : floor,
  }
}

export { fromUnits as loopUnitsToAmount, toUnits as loopAmountToUnits }
