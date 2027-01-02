import { earnApyFigures } from "@/app/lib/lend-system/earn-apy"
import type { LoopMarket } from "@/app/lib/loop-system/types"
import { borrowApyFigures, borrowSpokeName, formatBorrowPairLabel, maxLtvPctFromCollateralFactor, shownMaxLtvPct } from "@/app/lib/borrow-market-rows"
import { loopBorrowApyParts } from "@/app/lib/loop-system/detail"
import { loopOpeningLeverage, loopRulerMax } from "@/app/lib/loop-system/leverage-limits"
import { emptyBorrowSystemState, mergeConvexMarketSnapshots, type ConvexMarketSnapshot } from "@/app/lib/borrow-system/market-hydration"
import { selectBorrowableAssets } from "@/app/lib/borrow-system/selectors"
import { buildBorrowPageData } from "@/app/lib/borrow-system/read-model"
import { borrowOnlyTotals } from "@/app/lib/borrow-system/borrow-only-totals"
import { loopMarketsFromRows, type ServerLoopMarketRow } from "@/app/lib/loop-system/data"
import { withDebtReserveFixture, withLendFixture } from "@/app/lib/market-fixtures"
import { BORROW_WORDS, DEPOSIT_WORDS, PREMIUM_WORDS, RATE_WORDS, asksSafestLp } from "@/convex/lib/askAI/moneyWords"
import { SANDBOX_SNAPSHOT_LIMITS, asksDepositRate, asksUmbrellaRates, asksWhereToEarn, type SandboxSnapshot } from "@/convex/lib/askAI/sandboxSnapshot"
import { LOOP_CATEGORIES } from "@/app/lib/loop-system/categories"
import { knownMarketHref, type MarketAddressKind } from "@/app/lib/market-address/book"

export type SandboxMarketRow = NonNullable<SandboxSnapshot["markets"]>[number]

type ListRow = {
  scope?: string
  chainId?: number
  slug?: string
  symbol?: string
  spokeId?: string
  venueLabel?: string
  spokeName?: string
  borrowAprPct?: number
  supplyApyPct?: number
  riskPremiumApyPct?: number
  suppliedUsd?: number
  tvlUsd?: number
  borrowedUsd?: number
  availableUsd?: number
  utilizationPct?: number
  name?: string
  maxLtvPct?: number
  liquidationThresholdPct?: number
  premiumBps?: number
}

export const LOOP_SPOKES: Record<string, string> = {
  stable: "Uniswap v4 Leverage Stable",
  "blue-chip": "Uniswap v4 Leverage Blue-Chip",
  smart: "Uniswap v4 Leverage Smart",
}

const FAMILIES = [
  ["eth", "weth", "steth", "wsteth", "reth", "weeth", "cbeth"],
  ["btc", "wbtc", "cbbtc", "tbtc", "lbtc"],
]

const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : undefined)
const text = (value: string) => value.slice(0, SANDBOX_SNAPSHOT_LIMITS.text)

/** The market's page, for the answer to link it: only an address the app's book holds, whole, never a cut one. */
function pathOf(kind: MarketAddressKind, id: string): { path: string } | Record<string, never> {
  const path = knownMarketHref(kind, id)
  return path && path.length <= SANDBOX_SNAPSHOT_LIMITS.text ? { path } : {}
}

const LOOP_CATEGORY_TITLES = new Map(LOOP_CATEGORIES.map((category) => [category.id, category.title]))
const symbolsOf = (name: string) =>
  name
    .split(/[/\-–]/)
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean)

function score(symbols: readonly string[], words: ReadonlySet<string>): number {
  return symbols.reduce((total, symbol) => {
    if (words.has(symbol)) return total + 2
    return total + (FAMILIES.some((family) => family.includes(symbol) && family.some((member) => words.has(member))) ? 1 : 0)
  }, 0)
}

const LIST_WALLET = "ask-ai-borrow-list"

type ListRate = { apyPct: number; premiumApyPct?: number; premiumRange?: { minPct: number; maxPct: number } }

/**
 * Each Spoke asset's borrow rate as the Borrow list shows it, from the list's own selector: the base APY
 * (`borrowApyFigures`) and the green label beside it, the range of its collaterals' premiums
 * (`selectBorrowableAssets` → `riskPremiumRange`, `borrowablePremiumLabel`), "+0.51–2.54%", or one "+X%" when every
 * collateral pays the same (Ask AI said "4.90% APR" for every GHO Spoke while Borrow showed 5.02% APY plus
 * +0.51% to +2.54%).
 */
function borrowListRates(list: readonly ListRow[]): Map<string, ListRate> {
  const state = mergeConvexMarketSnapshots(emptyBorrowSystemState(LIST_WALLET, 0), list as unknown as ConvexMarketSnapshot[])
  return new Map(
    selectBorrowableAssets(state, LIST_WALLET).map((asset): [string, ListRate] => {
      const rate = borrowApyFigures(asset.borrowApr, asset.riskPremiumAprPct)
      const range = asset.riskPremiumRange
      if (range && range.maxPct - range.minPct >= 0.005) return [asset.id, { apyPct: rate.apyPct, premiumRange: range }]
      return [asset.id, { apyPct: rate.apyPct, premiumApyPct: range ? range.maxPct : rate.premiumApyPct }]
    }),
  )
}

const COLLATERAL_POOLS_MAX = 4
const COLLATERAL_ROWS_MAX = 24

/**
 * "What does borrowing USDC against my cbBTC/WETH LP cost": each market of the LP the question names, with what
 * borrowing each asset against it costs (that market's own rate and premium, the Borrow page's selector for that
 * collateral), the market's Max LTV, liquidation threshold and LP pledged, and what each asset has left to lend there.
 * The data had none of these.
 * Only the assets the question names, else every asset the market lends, at most `COLLATERAL_ROWS_MAX` rows.
 */
function collateralRowsFor(prompt: string, list: readonly ListRow[], words: ReadonlySet<string>, spokeNames: ReadonlyMap<string, string>): SandboxMarketRow[] {
  const matching = list
    .filter((row) => row.scope === "pool" && row.slug && (row.name ?? row.symbol))
    .filter((row) => {
      const tokens = symbolsOf(collateralName(row))
      return tokens.length >= 2 && tokens.every((token) => score([token], words) > 0)
    })
  const written = matching.filter((row) => namesPair(prompt.toLowerCase(), collateralName(row)))
  const plainWords = new Set([...words].map(plainToken))
  const exact = matching.filter((row) => symbolsOf(collateralName(row)).every((token) => plainWords.has(plainToken(token))))
  const named = written.length ? written : exact.length ? exact : matching
  // "WBTC / WETH v3": that version's markets only (the v2 market was listed beside the v3 one asked for).
  const version = /\bv[234]\b/.exec(prompt.toLowerCase())?.[0]
  const venueOf = (row: ListRow) => ((row.spokeId ? spokeNames.get(row.spokeId) : undefined) ?? row.venueLabel ?? "").toLowerCase()
  const ofVersion = version ? named.filter((row) => new RegExp(`\\b${version}\\b`).test(venueOf(row))) : []
  const pools = (ofVersion.length ? ofVersion : named).slice(0, COLLATERAL_POOLS_MAX)
  if (!pools.length) return []
  const state = mergeConvexMarketSnapshots(emptyBorrowSystemState(LIST_WALLET, 0), list as unknown as ConvexMarketSnapshot[])
  const pairTokens = new Set(pools.flatMap((pool) => symbolsOf(collateralName(pool))))
  const rows: SandboxMarketRow[] = []
  for (const pool of pools) {
    const assets = selectBorrowableAssets(state, LIST_WALLET, pool.slug)
    // A token of the LP counts as asked only where the question names the pair and the token outside it ("borrow USDC against USDC / WETH" dropped USDC).
    const asked = assets.filter(
      (asset) => words.has(asset.symbol.toLowerCase()) && (!pairTokens.has(asset.symbol.toLowerCase()) || (namesPair(prompt.toLowerCase(), collateralName(pool)) && namedOutsidePair(prompt.toLowerCase(), collateralName(pool), asset.symbol))),
    )
    const venue = pool.spokeId ? spokeNames.get(pool.spokeId) : undefined
    // The market page's Fee APY (a test network's listed fee rate included), Total Borrowed and Utilization.
    const shown = pool.slug ? state.markets[pool.slug]?.snapshot : undefined
    const pledgedUsd = num(pool.tvlUsd)
    const borrowedUsd = shown ? num(Number(shown.totalBorrowedUsd6) / 1e6) : undefined
    const poolFigures = {
      supplyApyPct: shown ? num(Math.round((Number(shown.feeApyWad) / 1e16) * 100) / 100) : undefined,
      borrowedUsd,
      utilizationPct: borrowedUsd !== undefined && pledgedUsd !== undefined && pledgedUsd > 0 ? Math.round((borrowedUsd / pledgedUsd) * 10_000) / 100 : undefined,
    }
    const lent = asked.length ? asked : assets
    // A market's assets go whole or not at all, so what its venue has left to lend adds up.
    if (rows.length > 0 && rows.length + lent.length > COLLATERAL_ROWS_MAX) continue
    for (const asset of lent) {
      const rate = borrowApyFigures(asset.borrowApr, asset.riskPremiumAprPct)
      const premium = rate.premiumApyPct
      rows.push({
        kind: "borrow",
        name: text(asset.symbol),
        slug: text(asset.id),
        ...(venue ? { spoke: text(venue) } : {}),
        collateral: text(collateralName(pool)),
        ...optional({
          borrowApyPct: num(rate.baseApyPct),
          riskPremiumPct: premium >= 0.005 ? premium : undefined,
          maxLtvPct: pageMaxLtvPct(pool.maxLtvPct, pool.liquidationThresholdPct),
          liquidationThresholdPct: num(pool.liquidationThresholdPct ?? pool.maxLtvPct),
          pledgedUsd,
          ...poolFigures,
          // What is left to borrow of this asset on this Spoke, the Borrowable list's "Available".
          availableUsd: num(asset.availableUsd),
          // What this asset has borrowed on this Spoke, the Borrowable list's "Borrowed": every asset of a market showed that market's one Total Borrowed.
          assetBorrowedUsd: num(asset.totalBorrowedUsd),
        }),
      })
    }
  }
  return rows.slice(0, COLLATERAL_ROWS_MAX)
}

/**
 * "The lowest-risk LP to borrow against": every LP market once, the highest Max LTV first, then the lowest risk premium,
 * each with the asset the question borrows, else the cheapest one it lends. A token named beside "LP" (or with no word
 * for borrowing) keeps the LPs that hold it; a whole pair named keeps them all, to compare it.
 */
function safestLpRowsFor(prompt: string, list: readonly ListRow[], words: ReadonlySet<string>, spokeNames: ReadonlyMap<string, string>): SandboxMarketRow[] {
  const asked = prompt.toLowerCase()
  const borrows = /\bborrow\w*\b/.test(asked) || BORROW_WORDS.test(asked)
  const pools = list
    .filter((row) => row.scope === "pool" && row.slug && (row.name ?? row.symbol))
    .map((pool) => ({ pool, tokens: symbolsOf(collateralName(pool)), ltv: pageMaxLtvPct(pool.maxLtvPct, pool.liquidationThresholdPct) ?? 0 }))
    .filter(({ ltv }) => ltv > 0)
  const held = [...new Set(pools.flatMap(({ tokens }) => tokens))].filter(
    (token) => words.has(token) && (!borrows || new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(token)}\\s+(?:lps?|pools?)\\b`).test(asked)),
  )
  const holding = held.length === 1 ? pools.filter(({ tokens }) => score(tokens, new Set(held)) > 0) : []
  const ranked = (holding.length ? holding : pools).sort(
    (a, b) => b.ltv - a.ltv || (num(a.pool.premiumBps) ?? Infinity) - (num(b.pool.premiumBps) ?? Infinity) || (num(b.pool.tvlUsd) ?? 0) - (num(a.pool.tvlUsd) ?? 0),
  )
  const state = mergeConvexMarketSnapshots(emptyBorrowSystemState(LIST_WALLET, 0), list as unknown as ConvexMarketSnapshot[])
  const rows: SandboxMarketRow[] = []
  for (const { pool, ltv } of ranked) {
    if (rows.length >= SANDBOX_SNAPSHOT_LIMITS.rows) break
    const rates = selectBorrowableAssets(state, LIST_WALLET, pool.slug)
      .map((asset) => ({ asset, rate: borrowApyFigures(asset.borrowApr, asset.riskPremiumAprPct) }))
      .sort((a, b) => a.rate.apyPct - b.rate.apyPct)
    const pick = (borrows && rates.find(({ asset }) => words.has(asset.symbol.toLowerCase()) && !held.includes(asset.symbol.toLowerCase()))) || rates[0]
    if (!pick) continue
    const venue = pool.spokeId ? spokeNames.get(pool.spokeId) : undefined
    rows.push({
      kind: "borrow",
      name: text(pick.asset.symbol),
      slug: text(pick.asset.id),
      ...(venue ? { spoke: text(venue) } : {}),
      collateral: text(collateralName(pool)),
      ...optional({
        borrowApyPct: num(pick.rate.baseApyPct),
        riskPremiumPct: pick.rate.premiumApyPct >= 0.005 ? pick.rate.premiumApyPct : undefined,
        maxLtvPct: ltv,
        liquidationThresholdPct: num(pool.liquidationThresholdPct ?? pool.maxLtvPct),
        pledgedUsd: num(pool.tvlUsd),
      }),
    })
  }
  return rows
}

function shownDebtFigures(row: ListRow): Pick<ListRow, "suppliedUsd" | "availableUsd" | "utilizationPct"> {
  if (num(row.suppliedUsd) === undefined || num(row.borrowedUsd) === undefined || num(row.availableUsd) === undefined) return {}
  const shown = withDebtReserveFixture(row as Parameters<typeof withDebtReserveFixture>[0])
  return { suppliedUsd: shown.suppliedUsd, availableUsd: shown.availableUsd, utilizationPct: shown.utilizationPct }
}

/** A Loop row's Max LTV as its page derives it, and its "Liquidation at" (one decimal); the factor stands in for a missing threshold. */
function loopRiskFigures(market: Pick<LoopMarket, "collateralFactor" | "liquidationThreshold">) {
  const factor = num(market.collateralFactor) !== undefined && market.collateralFactor > 0 ? market.collateralFactor * 100 : undefined
  const threshold = num(market.liquidationThreshold) !== undefined && market.liquidationThreshold! > 0 ? market.liquidationThreshold! * 100 : factor
  return { maxLtvPct: pageMaxLtvPct(factor, threshold), liquidationThresholdPct: threshold !== undefined ? Math.round(threshold * 10) / 10 : undefined }
}

/** Max LTV (%) as the Borrow and Loop pages show it, from the collateral factor and liquidation threshold (%): never the raw factor. */
export function pageMaxLtvPct(collateralFactorPct: number | undefined, liquidationThresholdPct?: number): number | undefined {
  const factor = num(collateralFactorPct)
  return factor !== undefined && factor > 0 ? shownMaxLtvPct(maxLtvPctFromCollateralFactor(factor, num(liquidationThresholdPct) ?? factor)) : undefined
}

/** A collateral market's pair, as the Borrow list names it ("cbBTC / WETH", ETH as WETH, never "cbBTC/WETH LP"). */
const collateralName = (row: ListRow) => formatBorrowPairLabel({ name: (row.name ?? row.symbol ?? "").replace(/\s+LPs?$/i, "").trim() })

const plainToken = (token: string) => token.toLowerCase().replace(/^w(eth|btc)$/, "$1")

const COLLATERAL_WORDS =
  /\b(?:lps?|collateral\w*|pledg\w*|ltv)\b|(?<!\p{L})(?:garant\p{L}*|colat\p{L}*|collat\p{L}*|sicherheit\p{L}*|onderpand|teminat\p{L}*|jaminan|agunan|залог\p{L}*|ضمان\p{L}*|जमानत)(?!\p{L})|抵押|担保|擔保|담보/iu

/** The LPs each Spoke accepts, with their Max LTV as the Borrow list writes it ("WETH / cbBTC (Max LTV 70%)"). */
function collateralsBySpoke(list: readonly ListRow[]): Map<string, string[]> {
  const spokes = new Map<string, Set<string>>()
  for (const row of list) {
    if (row.scope !== "pool" || !row.spokeId || !(row.name ?? row.symbol)) continue
    const ltv = pageMaxLtvPct(row.maxLtvPct, row.liquidationThresholdPct)
    const names = spokes.get(row.spokeId) ?? new Set<string>()
    names.add(text(`${collateralName(row)}${ltv ? ` (Max LTV ${ltv}%)` : ""}`))
    spokes.set(row.spokeId, names)
  }
  return new Map([...spokes].map(([id, names]) => [id, [...names].slice(0, SANDBOX_SNAPSHOT_LIMITS.rows)]))
}

/**
 * The Borrow page's "Collateral pledged", as its header adds it up (`buildBorrowPageData`, then `borrowOnlyTotals`):
 * every LP market's pledged collateral, less the Leverage pools the Borrow page leaves to Leverage (each pair whose
 * pool `loopPoolSlugs` names, on its Spoke). Asked for the total pledged, the rows listed were summed, or none given.
 */
export function borrowPledgedUsd(list: readonly ListRow[], loopPoolSlugs: ReadonlySet<string> = new Set()): number | undefined {
  if (!list.some((row) => row.scope === "pool")) return undefined
  const state = mergeConvexMarketSnapshots(emptyBorrowSystemState(LIST_WALLET, 0), list as unknown as ConvexMarketSnapshot[])
  const page = buildBorrowPageData(state, LIST_WALLET)
  const pairOf = (pool: (typeof page.poolCatalog)[number]) => `${pool.spoke.toLowerCase()}|${formatBorrowPairLabel(pool)}`
  const loopPairs = new Set(page.poolCatalog.filter((pool) => loopPoolSlugs.has(pool.id)).map(pairOf))
  const pools = page.poolCatalog.map((pool) => (loopPairs.has(pairOf(pool)) ? { ...pool, loopPool: true } : pool))
  return num(borrowOnlyTotals(page.heroMetrics, pools, page.borrowableAssets).totalTvlUsd)
}

/** Each Borrow row carries the Borrow page's pledged total (`listSuppliedUsd`), as each Earn row carries Earn's. */
function withPledgedTotal(rows: readonly SandboxMarketRow[], pledgedUsd: number | undefined): SandboxMarketRow[] {
  if (pledgedUsd === undefined) return [...rows]
  return rows.map((row) => (row.kind === "borrow" ? { ...row, listSuppliedUsd: pledgedUsd } : row))
}

function withListTotals(rows: readonly SandboxMarketRow[]): SandboxMarketRow[] {
  const earn = rows.filter((row) => row.kind === "earn")
  const total = (key: "suppliedUsd" | "borrowedUsd") =>
    earn.length && earn.every((row) => row[key] !== undefined) ? earn.reduce((sum, row) => sum + row[key]!, 0) : undefined
  const totals = { listCount: earn.length, ...optional({ listSuppliedUsd: total("suppliedUsd"), listBorrowedUsd: total("borrowedUsd") }) }
  return rows.map((row) => (row.kind === "earn" ? { ...row, ...totals } : row))
}

export function loopBorrowRate(debt: Pick<LoopMarket["debt"], "borrowApy" | "riskPremiumBps">): { borrowApyPct?: number; riskPremiumPct?: number } {
  const { baseApy, premiumLabel } = loopBorrowApyParts(debt.borrowApy, debt.riskPremiumBps)
  const borrowApyPct = pct(baseApy)
  const totalPct = pct(debt.borrowApy)
  return optional({
    borrowApyPct,
    riskPremiumPct: premiumLabel && borrowApyPct !== undefined && totalPct !== undefined ? Math.round((totalPct - borrowApyPct) * 100) / 100 : undefined,
  })
}

/** The Sandbox markets a question goes with, at most the snapshot's row limit: the rows whose tokens it names first (a borrow row by its lowest APY, an Earn row by its highest APY, a Loop by its highest net APY), or, when it names none, the cheapest Borrow Spokes, the best Earn rates and every Loop market. */
export function sandboxMarketRowsFor(
  prompt: string,
  list: readonly ListRow[],
  loops: readonly LoopMarket[],
  loopSpokes?: ReadonlyMap<string, LoopSpokeLine>,
  sandboxLoopSpokes = true,
  /** Every Leverage pool the chain lists (`loop.markets`), the ones no Leverage category takes included. */
  listedLeveragePools?: ReadonlySet<string>,
): SandboxMarketRow[] {
  const spokeNames = new Map<string, string>()
  for (const row of list) {
    const name = row.spokeName?.trim() ? borrowSpokeName(row.spokeName) : row.venueLabel
    if (row.scope === "pool" && row.spokeId && name && !spokeNames.has(row.spokeId))
      spokeNames.set(row.spokeId, name.replace(/\s+LPs?$/i, "").trim())
  }
  // A chain's Leverage Spokes, every pool of which is a Leverage market's: the Borrow page leaves their pools to Leverage and lists no group for them ("Uniswap v4 Dynamic Stable" stood in the GHO borrow card).
  // The Borrow page leaves out every pool `loop.markets` lists; the opened markets alone missed the "Dynamic" Spokes' pools.
  const leveragePools = new Set([...loops.map((market) => market.poolSlug), ...(listedLeveragePools ?? [])])
  const leverageSpokes = sandboxLoopSpokes ? new Set<string>() : leverageOnlySpokes(list, leveragePools)
  let rows: SandboxMarketRow[] = []
  const lpsBySpoke = COLLATERAL_WORDS.test(prompt) ? collateralsBySpoke(list) : null
  const rates = list.some((row) => row.scope === "asset") ? borrowListRates(list) : new Map<string, never>()
  for (let row of list) {
    if (!row.slug || !row.symbol) continue
    const { slug, symbol } = row
    if (row.scope === "asset") {
      if (row.spokeId && leverageSpokes.has(row.spokeId)) continue
      row = { ...row, ...shownDebtFigures(row) }
      const spoke = row.spokeId ? spokeNames.get(row.spokeId) : undefined
      // The Borrow list's APY and premium, never the Hub's bare APR (a row it has not built: the APR as an APY).
      const rate: ListRate | undefined =
        rates.get(slug) ?? (num(row.borrowAprPct) !== undefined ? borrowApyFigures(row.borrowAprPct!) : undefined)
      rows.push({
        kind: "borrow",
        name: text(symbol),
        slug: text(slug),
        ...(spoke ? { spoke: text(spoke) } : {}),
        ...(row.spokeId && lpsBySpoke?.get(row.spokeId)?.length ? { collaterals: lpsBySpoke.get(row.spokeId)! } : {}),
        ...pathOf("asset", slug),
        ...optional({
          borrowApyPct: num(rate?.apyPct),
          riskPremiumPct: rate?.premiumApyPct !== undefined && rate.premiumApyPct >= 0.005 ? rate.premiumApyPct : undefined,
          riskPremiumMinPct: rate?.premiumRange?.minPct,
          riskPremiumMaxPct: rate?.premiumRange?.maxPct,
          borrowedUsd: num(row.borrowedUsd),
          drawCapUsd: num(row.suppliedUsd),
          availableUsd: num(row.availableUsd),
          utilizationPct: num(row.utilizationPct),
        }),
      })
    } else if (row.scope === "lend") {
      rows.push(earnRow(row))
    }
  }
  for (const market of loops) {
    const spoke = sandboxLoopSpokes && market.category ? LOOP_SPOKES[market.category] : undefined
    const spokeLine = loopSpokes?.get(market.poolSlug)
    // The Loop page's Borrow APY: the base rate and the green "+X%" this market's risk premium adds (`loopBorrowApyParts`), never the total in one figure (Ask AI said 6.32% where the Loop page read 5.02% +1.30%).
    const borrowRate = loopBorrowRate(market.debt)
    const category = market.category ? LOOP_CATEGORY_TITLES.get(market.category) : undefined
    rows.push({
      kind: "loop",
      name: text(market.pairLabel),
      slug: text(market.id),
      ...(spoke ? { spoke } : {}),
      ...(category ? { category } : {}),
      ...(market.debt.symbol ? { debt: text(market.debt.symbol) } : {}),
      ...pathOf("loop", market.id),
      ...optional({
        netApyPct: pct(market.netApyAtMax),
        targetLeverage: num(market.targetLeverage) !== undefined ? Math.round(market.targetLeverage! * 100) / 100 : undefined,
        openingLeverage: num(loopOpeningLeverage(market)),
        debtPriceUsd: num(market.debt.priceUsd),
        ...borrowRate,
        // The market's deposits, as its page's Total Deposits: a Leverage market's size, never its available liquidity.
        suppliedUsd: num(market.tvlUsd),
        borrowedUsd: num(spokeLine?.loopBorrowedUsd),
        drawCapUsd: num(spokeLine?.drawCapUsd),
        availableUsd: num(market.availableLiquidityUsd),
        utilizationPct: num(market.utilizationPct),
        // Where the Loop form's ruler stops (Max LTV, the market's maximum and minimum health factor), so a card never asks for more.
        maxLeverage: num(loopRulerMax(market)),
        // The Loop page's Max LTV and "Liquidation at": "its Max LTV isn't provided".
        ...loopRiskFigures(market),
      }),
    })
  }
  rows = withListTotals(rows)
  const words = new Set(prompt.toLowerCase().split(/[^a-z0-9.]+/).filter(Boolean))
  if (asksSafestLp(prompt)) {
    const safest = safestLpRowsFor(prompt, list, words, spokeNames)
    if (safest.length) return safest
  }
  const collateral = collateralRowsFor(prompt, list, words, spokeNames)
  const KIND_ORDER = { borrow: 0, earn: 1, loop: 2, umbrella: 3 } as const
  const rate = (row: SandboxMarketRow) =>
    row.kind === "earn" ? -((row.supplyApyPct ?? 0) + (row.riskPremiumPct ?? 0)) : row.kind === "loop" ? -(row.netApyPct ?? -Infinity) : (row.borrowApyPct ?? row.borrowAprPct ?? Infinity)
  const best = (a: SandboxMarketRow, b: SandboxMarketRow) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || rate(a) - rate(b)
  const asked = prompt.toLowerCase()
  const wanted: SandboxMarketRow["kind"] | null = /\b(?:loops?|looping|leverage)\b/.test(asked)
    ? "loop"
    : /\b(?:borrow\w*|debt|loans?|spokes?)\b/.test(asked) || BORROW_WORDS.test(asked)
      ? "borrow"
      : /\b(?:earn\w*|yields?|supply|supplying|deposit\w*|lend\w*)\b/.test(asked) || DEPOSIT_WORDS.test(asked)
        ? "earn"
        : null
  const lead = (row: SandboxMarketRow) => (wanted && row.kind === wanted ? 1 : 0)
  // "The best Loop", "the top Earn rate": ranked over every market of that kind, never only the ones holding a token the question also names ("best Loop" said USDC / WETH 17.85% while the Loop page's top was USDT / WETH 20.12%).
  // "Every Earn market", "list all the Leverage markets": every row of that kind, whatever token the question also names ("list every Earn market" sent 2 of the 16).
  const everyOfKind =
    wanted && ((SUPERLATIVE.test(asked) && ranksWholeKind(wanted, rows, words)) || (EVERY_WORDS.test(asked) && (wanted !== "borrow" || ranksWholeKind(wanted, rows, words))))
      ? rows.filter((row) => row.kind === wanted).sort(best)
      : []
  if (collateral.length && !everyOfKind.length && namesPairAsMarket(asked, collateral[0]!.collateral!)) {
    const loopsOfPair = wanted === "loop" ? rows.filter((row) => row.kind === "loop" && samePair(row.name, collateral[0]!.collateral!)) : []
    const earnOfNamed = asksDepositRate(asked) ? rows.filter((row) => row.kind === "earn" && score([row.name.toLowerCase()], words) >= 2) : []
    // A Leverage question about a pair is answered from its Leverage markets: the Borrow Spokes that take the pair's LP go only when it has none.
    return [...(loopsOfPair.length ? [] : collateral), ...loopsOfPair, ...earnOfNamed].slice(0, SANDBOX_SNAPSHOT_LIMITS.rows)
  }
  const scored = rows
    .map((row) => ({ row, score: score(row.kind === "loop" ? symbolsOf(row.name) : [row.name.toLowerCase()], words) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => lead(b.row) - lead(a.row) || b.score - a.score || best(a.row, b.row))
  if (scored.length) {
    const room = SANDBOX_SNAPSHOT_LIMITS.rows - collateral.length - everyOfKind.length
    const kept = scored.filter((entry) => !everyOfKind.includes(entry.row)).slice(0, Math.max(0, room)).map((entry) => entry.row)
    // A token's Earn rows always go, every token's: "the USDC supply APY" must never lose it behind 16 USDC Spokes and 3 Loops, nor GHO's behind USDC's ("GHO has no deposit APY listed").
    const earn = scored
      .filter((entry) => entry.row.kind === "earn" && entry.score >= (wanted === "earn" ? 1 : 2) && !kept.includes(entry.row) && !everyOfKind.includes(entry.row))
      .map((entry) => entry.row)
    const named = earn.length ? [...kept.slice(0, Math.max(0, kept.length - earn.length)), ...earn] : kept
    return [...collateral, ...everyOfKind, ...named].slice(0, SANDBOX_SNAPSHOT_LIMITS.rows)
  }
  const top = (kind: SandboxMarketRow["kind"], count: number) => rows.filter((row) => row.kind === kind).sort(best).slice(0, count)
  // "The best loop for stablecoins" names no token: every Loop goes, best first, never only the top 20 behind Borrow and Earn.
  if (everyOfKind.length) return [...everyOfKind, ...rows.filter((row) => row.kind !== wanted).sort(best)].slice(0, SANDBOX_SNAPSHOT_LIMITS.rows)
  if (wanted === "earn") return [...top("earn", rows.length), ...top("borrow", 12), ...top("loop", 20)].slice(0, SANDBOX_SNAPSHOT_LIMITS.rows)
  return [...top("borrow", 12), ...top("earn", 8), ...top("loop", 20)].slice(0, SANDBOX_SNAPSHOT_LIMITS.rows)
}

function earnRow(listRow: ListRow): SandboxMarketRow {
  const row = withLendFixture(listRow as Parameters<typeof withLendFixture>[0]) as ListRow
  return {
    kind: "earn",
    name: text(row.symbol ?? ""),
    slug: text(row.slug ?? ""),
    ...(row.slug ? pathOf("earn", row.slug) : {}),
    ...optional({
      supplyApyPct: row.supplyApyPct != null && Number.isFinite(row.supplyApyPct) ? earnApyFigures(row.supplyApyPct, row.riskPremiumApyPct).baseApyPct : undefined,
      riskPremiumPct: earnPremiumPct(row.riskPremiumApyPct),
      suppliedUsd: num(row.suppliedUsd),
      borrowedUsd: num(row.borrowedUsd),
      availableUsd: num(row.availableUsd),
      utilizationPct: num(row.utilizationPct),
    }),
  }
}

export function earnMarketRows(list: readonly ListRow[]): SandboxMarketRow[] {
  return withListTotals(list.filter((row) => row.scope === "lend" && row.slug && row.symbol).map(earnRow))
    .sort((a, b) => (b.suppliedUsd ?? 0) - (a.suppliedUsd ?? 0))
    .slice(0, SANDBOX_SNAPSHOT_LIMITS.rows)
}

export type OwnEarnDeposit = { symbol: string; valueUsd: number }

export function withEarnPageTotals(list: readonly ListRow[], captured: readonly ListRow[], own: readonly OwnEarnDeposit[]): ListRow[] {
  const capturedBySlug = new Map(captured.filter((row) => row.scope === "lend" && row.slug).map((row) => [row.slug!.toLowerCase(), row]))
  const ownUsd = new Map<string, number>()
  for (const deposit of own)
    if (deposit.valueUsd > 0) ownUsd.set(deposit.symbol.toUpperCase(), (ownUsd.get(deposit.symbol.toUpperCase()) ?? 0) + deposit.valueUsd)
  return list.map((row) => {
    if (row.scope !== "lend" || !row.slug) return row
    const base = capturedBySlug.get(row.slug.toLowerCase())
    const usd = num(base?.suppliedUsd)
    if (!base || usd === undefined) return row
    const added = ownUsd.get((row.symbol ?? "").toUpperCase()) ?? 0
    const supplied = usd + added
    const borrowedUsd = Math.max(0, usd * ((num(base.utilizationPct) ?? 0) / 100))
    return {
      ...row,
      suppliedUsd: supplied,
      ...(num(base.availableUsd) !== undefined ? { availableUsd: base.availableUsd! + added } : {}),
      ...(num(base.borrowedUsd) !== undefined ? { borrowedUsd: base.borrowedUsd } : {}),
      ...(num(base.utilizationPct) !== undefined ? { utilizationPct: supplied > 0 ? (borrowedUsd / supplied) * 100 : 0 } : {}),
    }
  })
}

const SUPERLATIVE = /\b(?:best|top|highest|lowest|cheapest|biggest|largest|most|least|rank\w*)\b/
/** A question for every market of a kind: "every", "all", "each", "list them". */
const EVERY_WORDS = /\b(?:all|every|each|list)\b/

/** Whether a "best" question is ranked over every market of its kind: always for Loops (a token named elsewhere in the question never narrows them), and for Borrow or Earn when it names no token of that kind ("the best Earn rate"; "the cheapest place to borrow WBTC" stays WBTC's). */
function ranksWholeKind(kind: SandboxMarketRow["kind"], rows: readonly SandboxMarketRow[], words: ReadonlySet<string>): boolean {
  if (kind === "loop") return true
  return !rows.some((row) => row.kind === kind && score([row.name.toLowerCase()], words) > 0)
}

const escapeRegExp = (token: string) => token.replace(/[.*+?^${}()|[\]\\]/g, (match) => `\\${match}`)

function namesPairAsMarket(prompt: string, pair: string): boolean {
  if (/\b(?:lps?|pools?|pair|against|collateral|pledged?)\b/.test(prompt)) return true
  return namesPair(prompt, pair)
}

function namesPair(prompt: string, pair: string): boolean {
  const [a, b] = symbolsOf(pair).map((token) => escapeRegExp(plainToken(token)))
  if (!a || !b) return false
  return new RegExp(`(?:^|[^a-z0-9])(?:${a}\\s*[/\\-–]\\s*${b}|${b}\\s*[/\\-–]\\s*${a})(?:$|[^a-z0-9])`).test(prompt.replace(/\bw(eth|btc)\b/g, "$1"))
}

/** Whether the question names a token besides in the written pair itself ("GHO vs USDC against a USDC / WETH LP"). */
function namedOutsidePair(prompt: string, pair: string, symbol: string): boolean {
  const [a, b] = symbolsOf(pair).map((token) => escapeRegExp(plainToken(token)))
  const plain = prompt.replace(/\bw(eth|btc)\b/g, "$1")
  const rest = a && b ? plain.replace(new RegExp(`${a}\\s*[/\\-–]\\s*${b}|${b}\\s*[/\\-–]\\s*${a}`, "g"), " ") : plain
  return new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(plainToken(symbol))}(?:$|[^a-z0-9])`).test(rest)
}

function samePair(loop: string, collateral: string): boolean {
  const a = symbolsOf(loop).map(plainToken).sort()
  const b = symbolsOf(collateral).map(plainToken).sort()
  return a.length === b.length && a.every((token, index) => token === b[index])
}

/** An Earn row's risk-premium share of its APY, to the cent the Earn list's "+X%" shows; none below +0.01%. */
function earnPremiumPct(value: number | undefined): number | undefined {
  const premium = num(value)
  return premium !== undefined && premium >= 0.005 ? Math.round(premium * 100) / 100 : undefined
}

/** A 0..1 rate as a percent with two decimals. */
const pct = (value: number | undefined) => (num(value) !== undefined ? Math.round(value! * 10_000) / 100 : undefined)

type LoopSpokeLine = { loopBorrowedUsd?: number; drawCapUsd?: number }

export function marketRowsForOlderBackend(rows: readonly SandboxMarketRow[]): SandboxMarketRow[] {
  return rows.filter((row) => !row.collateral).map((row) => {
    const {
      netApyPct: _net,
      targetLeverage: _leverage,
      openingLeverage: _opening,
      debtPriceUsd: _debtPrice,
      borrowApyPct,
      riskPremiumPct,
      riskPremiumMinPct: _min,
      riskPremiumMaxPct: _max,
      collateral: _collateral,
      maxLtvPct: _maxLtv,
      liquidationThresholdPct: _threshold,
      listCount: _count,
      listSuppliedUsd: _supplied,
      listBorrowedUsd: _borrowed,
      collaterals: _collaterals,
      category: _category,
      debt: _debt,
      path: _path,
      ...older
    } = row
    const loopTotal = row.kind === "loop" && borrowApyPct !== undefined ? Math.round((borrowApyPct + (riskPremiumPct ?? 0)) * 100) / 100 : borrowApyPct
    return row.kind !== "earn" && loopTotal !== undefined ? { ...older, borrowAprPct: loopTotal } : older
  })
}

/** A market row as a backend from before a row's Loop section, borrowed token and page address takes it. */
export function withoutRowLinks(row: SandboxMarketRow): SandboxMarketRow {
  const { category: _category, debt: _debt, path: _path, ...older } = withoutAssetBorrowed(row)
  return older
}

/** A row as a backend from before a collateral row's own asset figures takes it (send shape 8). */
export function withoutAssetBorrowed(row: SandboxMarketRow): SandboxMarketRow {
  const { assetBorrowedUsd: _assetBorrowedUsd, ...older } = row
  return older
}

/** The Spokes every pool of which is a Leverage market's pool. */
function leverageOnlySpokes(list: readonly ListRow[], leveragePools: ReadonlySet<string>): Set<string> {
  const pools = new Map<string, boolean>()
  for (const row of list) {
    if (row.scope !== "pool" || !row.spokeId || !row.slug) continue
    pools.set(row.spokeId, (pools.get(row.spokeId) ?? true) && leveragePools.has(row.slug))
  }
  return new Set([...pools].flatMap(([spoke, leverageOnly]) => (leverageOnly ? [spoke] : [])))
}

/** Only the figures that are there: an absent one is left out, never sent as zero. */
function optional<T extends Record<string, number | undefined>>(fields: T): Partial<Record<keyof T, number>> {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as Partial<Record<keyof T, number>>
}

async function sandboxMarketList(own: readonly OwnEarnDeposit[]): Promise<ListRow[]> {
  const [{ resolveSnapshotQuery, capturedMarketList }, { isOffHubSpokeRow }] = await Promise.all([
    import("@sandbox/app/lib/sandbox-data/snapshot-resolver"),
    import("@sandbox/app/lib/sandbox-data/hub-spoke-ledger"),
  ])
  const [listed, captured] = await Promise.all([resolveSnapshotQuery("markets:listMarketSnapshots"), capturedMarketList()])
  // Exactly the Spokes the Hub pages list: a Solana Spoke lends from no Ethereum Hub, so "the cost to borrow GHO" never lists Raydium or Orca beside the Hub's own Spokes (17 GHO rows against the Hub page's 14).
  const list: ListRow[] = Array.isArray(listed) ? listed.filter((row) => !(row?.scope === "asset" && isOffHubSpokeRow(row))) : []
  return withEarnPageTotals(list, Array.isArray(captured) ? (captured as ListRow[]) : [], own)
}

export async function sandboxMarketRows(prompt: string, own: readonly OwnEarnDeposit[] = []): Promise<SandboxMarketRow[]> {
  const [{ resolveSnapshotQuery }, { sandboxLoopMarkets }] = await Promise.all([
    import("@sandbox/app/lib/sandbox-data/snapshot-resolver"),
    import("@/app/lib/sandbox-mode/loop-markets"),
  ])
  const [list, multiply] = await Promise.all([sandboxMarketList(own), resolveSnapshotQuery("markets:listMultiplyMarketSnapshots")])
  const loops = sandboxLoopMarkets(Array.isArray(multiply) ? multiply : [])
  const lines = await Promise.all(
    loops.map(async (market) => {
      const line = (await resolveSnapshotQuery("loop:debtSpokeBySlug", { slug: market.poolSlug }).catch(() => null)) as LoopSpokeLine | null
      return [market.poolSlug, line ?? {}] as const
    }),
  )
  // The Sandbox's Borrow page reads no Leverage pools to leave out: its header is every LP market's.
  return withPledgedTotal(sandboxMarketRowsFor(prompt, list, loops, new Map(lines)), borrowPledgedUsd(list))
}

export async function sandboxEarnMarkets(own: readonly OwnEarnDeposit[] = []): Promise<SandboxMarketRow[]> {
  return earnMarketRows(await sandboxMarketList(own))
}

/** A pair written out ("GHO/USDC Uniswap v3"): a question about that LP's market, whatever else it says. */
const WRITTEN_PAIR = /(?<![a-z0-9])[a-z][a-z0-9.]{1,10}\s*\/\s*[a-z][a-z0-9.]{1,10}(?![a-z0-9])/i

const MARKET_QUESTION =
  /\b(?:rates?|apy|apr|borrow\w*|earn\w*|deposit\w*|suppl\w*|lend\w*|loops?|looping|leverage|yields?|costs?|cheapest|premium|markets?|spokes?|pays?|interest|ltv|liquidation|draw cap|utili[sz]ation)\b/i

/**
 * A chain's markets for a question, as its Borrow, Earn and Loop pages show them: the same `markets.listMarketSnapshots`
 * and `loop.markets` reads, through the pages' own functions (the Borrow list's selector and premium range, Earn's and
 * the debt reserves' test-network figures, `loopMarketsFromRows`). The backend's own rows carry the chain's bare APRs:
 * "4.90% APR" for a Spoke Borrow showed at 5.45% APY with a green "+X%". None for a question about
 * no market.
 */
export async function chainMarketRows(
  prompt: string,
  read: { list: () => Promise<unknown>; loops: () => Promise<unknown>; umbrella?: () => Promise<readonly UmbrellaStakeRate[]> },
): Promise<SandboxMarketRow[]> {
  // Where a token earns most is Earn's rate or Umbrella's: "the best APY on USDC" names Umbrella USDC too.
  const stakes = (/\bumbrella\b/i.test(prompt) || asksWhereToEarn(prompt)) && read.umbrella ? umbrellaRows(await read.umbrella().catch(() => [])) : []
  if (asksUmbrellaRates(prompt)) return stakes
  // Umbrella's rows take room within the backend's row limit, never past it: 40 rows and 2 stakes were refused, and the question went with no page rows at all.
  return [...(await productMarketRows(prompt, read)).slice(0, Math.max(0, SANDBOX_SNAPSHOT_LIMITS.rows - stakes.length)), ...stakes]
}

type UmbrellaStakeRate = { symbol: string; apyPct: number; active: boolean }

const umbrellaRows = (markets: readonly UmbrellaStakeRate[]): SandboxMarketRow[] =>
  markets.flatMap((market) =>
    market.active && Number.isFinite(market.apyPct)
      ? [{ kind: "umbrella" as const, name: market.symbol, slug: `umbrella-${market.symbol.toLowerCase()}`, supplyApyPct: market.apyPct }]
      : [],
  )

async function productMarketRows(
  prompt: string,
  read: { list: () => Promise<unknown>; loops: () => Promise<unknown> },
): Promise<SandboxMarketRow[]> {
  if (!asksSafestLp(prompt) && ![MARKET_QUESTION, BORROW_WORDS, DEPOSIT_WORDS, RATE_WORDS, PREMIUM_WORDS, COLLATERAL_WORDS, WRITTEN_PAIR].some((words) => words.test(prompt))) return []
  const [listed, loopRows] = await Promise.all([read.list(), read.loops().catch(() => [])])
  const list = Array.isArray(listed) ? (listed as ListRow[]) : []
  if (!list.length) return []
  const state = mergeConvexMarketSnapshots(emptyBorrowSystemState(LIST_WALLET, 0), list as unknown as ConvexMarketSnapshot[])
  // As the Loop list hydrates them: each market's debt figures are the Borrow list's for that collateral.
  const loops = Array.isArray(loopRows)
    ? loopMarketsFromRows(loopRows as ServerLoopMarketRow[], (slug) => ({ assets: selectBorrowableAssets(state, LIST_WALLET, slug) }))
    : []
  const loopPoolSlugs = new Set(Array.isArray(loopRows) ? (loopRows as ServerLoopMarketRow[]).map((row) => row.slug) : [])
  return withPledgedTotal(sandboxMarketRowsFor(prompt, list, loops, undefined, false, loopPoolSlugs), borrowPledgedUsd(list, loopPoolSlugs))
}
