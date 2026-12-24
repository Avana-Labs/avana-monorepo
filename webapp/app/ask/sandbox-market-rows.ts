import { earnApyFigures } from "@/app/lib/lend-system/earn-apy"
import type { LoopMarket } from "@/app/lib/loop-system/types"
import { borrowApyFigures, borrowSpokeName, formatBorrowPairLabel } from "@/app/lib/borrow-market-rows"
import { loopBorrowApyParts } from "@/app/lib/loop-system/detail"
import { loopOpeningLeverage } from "@/app/lib/loop-system/leverage-limits"
import { emptyBorrowSystemState, mergeConvexMarketSnapshots, type ConvexMarketSnapshot } from "@/app/lib/borrow-system/market-hydration"
import { selectBorrowableAssets } from "@/app/lib/borrow-system/selectors"
import { loopMarketsFromRows, type ServerLoopMarketRow } from "@/app/lib/loop-system/data"
import { withDebtReserveFixture, withLendFixture } from "@/app/lib/market-fixtures"
import { BORROW_WORDS, DEPOSIT_WORDS, RATE_WORDS } from "@/convex/lib/askAI/moneyWords"
import { SANDBOX_SNAPSHOT_LIMITS, asksDepositRate, asksUmbrellaRates, type SandboxSnapshot } from "@/convex/lib/askAI/sandboxSnapshot"

/** One Sandbox market as Ask AI is sent it: a Borrow Spoke's asset, an Earn Hub asset or a Loop market. */
export type SandboxMarketRow = NonNullable<SandboxSnapshot["markets"]>[number]

/** The fields of the Sandbox market list (`markets:listMarketSnapshots`) these rows read. */
type ListRow = {
  scope?: string
  chainId?: number
  slug?: string
  symbol?: string
  spokeId?: string
  venueLabel?: string
  /** A pool's Spoke, as its Borrow section is titled (model.ts `listSnapshots`). */
  spokeName?: string
  borrowAprPct?: number
  supplyApyPct?: number
  riskPremiumApyPct?: number
  suppliedUsd?: number
  /** A pool: the LP pledged in it. */
  tvlUsd?: number
  borrowedUsd?: number
  availableUsd?: number
  utilizationPct?: number
  name?: string
  maxLtvPct?: number
  liquidationThresholdPct?: number
}

/** The Loop Spoke each Loop tab borrows through (the Sandbox ledger's names). */
export const LOOP_SPOKES: Record<string, string> = {
  stable: "Uniswap v4 Loop Stable",
  "blue-chip": "Uniswap v4 Loop Blue-Chip",
  smart: "Uniswap v4 Loop Smart",
}

/** The token families a question names loosely: "BTC" asks about WBTC, "ETH" about WETH. */
const FAMILIES = [
  ["eth", "weth", "steth", "wsteth", "reth", "weeth", "cbeth"],
  ["btc", "wbtc", "cbbtc", "tbtc", "lbtc"],
]

const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : undefined)
const text = (value: string) => value.slice(0, SANDBOX_SNAPSHOT_LIMITS.text)
const symbolsOf = (name: string) =>
  name
    .split(/[/\-–]/)
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean)

/** How closely a row's tokens match the ones the question names: 2 a token named, 1 its family. */
function score(symbols: readonly string[], words: ReadonlySet<string>): number {
  return symbols.reduce((total, symbol) => {
    if (words.has(symbol)) return total + 2
    return total + (FAMILIES.some((family) => family.includes(symbol) && family.some((member) => words.has(member))) ? 1 : 0)
  }, 0)
}

/** A wallet with no positions: the Borrow list as a fresh wallet sees it. */
const LIST_WALLET = "ask-ai-borrow-list"

/** A Spoke asset's rate as Ask AI is sent it: the APY, and its premium as one "+X%" or as the range by collateral. */
type ListRate = { apyPct: number; premiumApyPct?: number; premiumRange?: { minPct: number; maxPct: number } }

/**
 * Each Spoke asset's borrow rate as the Borrow list shows it, from the list's own selector: the base APY
 * (`borrowApyFigures`) and the green label beside it, the range of its collaterals' premiums
 * (`selectBorrowableAssets` → `riskPremiumRange`, `borrowablePremiumLabel`), "+0.51–2.54%", or one "+X%" when every
 * collateral pays the same (22 Dec review: Ask AI said "4.90% APR" for every GHO Spoke while Borrow showed 5.02% APY plus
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

/** The most collateral markets, and rows, a "borrow X against my LP" question gets. */
const COLLATERAL_POOLS_MAX = 4
const COLLATERAL_ROWS_MAX = 12

/**
 * "What does borrowing USDC against my cbBTC/WETH LP cost": each market of the LP the question names, with what
 * borrowing each asset against it costs (that market's own rate and premium, the Borrow page's selector for that
 * collateral) and the market's Max LTV and liquidation threshold. The data had none of these (23 Dec deep dive).
 * Only the assets the question names, else every asset the market lends, at most `COLLATERAL_ROWS_MAX` rows.
 */
function collateralRowsFor(prompt: string, list: readonly ListRow[], words: ReadonlySet<string>, spokeNames: ReadonlyMap<string, string>): SandboxMarketRow[] {
  const matching = list
    .filter((row) => row.scope === "pool" && row.slug && (row.name ?? row.symbol))
    .filter((row) => {
      const tokens = symbolsOf(collateralName(row))
      return tokens.length >= 2 && tokens.every((token) => score([token], words) > 0)
    })
  // The pair as the question writes it, in either order and ETH as WETH; else the pools of exactly the tokens it names;
  // else their families. "USDC against my cbBTC/WETH LP" listed WETH/USDC and WBTC pools first, and WETH/cbBTC was cut.
  const written = matching.filter((row) => namesPair(prompt.toLowerCase(), collateralName(row)))
  const plainWords = new Set([...words].map(plainToken))
  const exact = matching.filter((row) => symbolsOf(collateralName(row)).every((token) => plainWords.has(plainToken(token))))
  const pools = (written.length ? written : exact.length ? exact : matching).slice(0, COLLATERAL_POOLS_MAX)
  if (!pools.length) return []
  const state = mergeConvexMarketSnapshots(emptyBorrowSystemState(LIST_WALLET, 0), list as unknown as ConvexMarketSnapshot[])
  const pairTokens = new Set(pools.flatMap((pool) => symbolsOf(collateralName(pool))))
  const rows: SandboxMarketRow[] = []
  for (const pool of pools) {
    const assets = selectBorrowableAssets(state, LIST_WALLET, pool.slug)
    // The assets asked about (not the LP's own tokens), else every one the market lends.
    const asked = assets.filter((asset) => words.has(asset.symbol.toLowerCase()) && !pairTokens.has(asset.symbol.toLowerCase()))
    const venue = pool.spokeId ? spokeNames.get(pool.spokeId) : undefined
    for (const asset of asked.length ? asked : assets) {
      // This collateral's own rate: the base APY and its exact "+X%" (the same figure as `collateralPremiumApyPct`), which
      // add up to what a borrow against it pays.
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
          maxLtvPct: num(pool.maxLtvPct),
          liquidationThresholdPct: num(pool.liquidationThresholdPct ?? pool.maxLtvPct),
          pledgedUsd: num(pool.tvlUsd),
        }),
      })
    }
  }
  return rows.slice(0, COLLATERAL_ROWS_MAX)
}

/** A Spoke row's borrowed, draw cap, available and utilization as its page shows them (test-network fixture applied). */
function shownDebtFigures(row: ListRow): Pick<ListRow, "suppliedUsd" | "availableUsd" | "utilizationPct"> {
  if (num(row.suppliedUsd) === undefined || num(row.borrowedUsd) === undefined || num(row.availableUsd) === undefined) return {}
  const shown = withDebtReserveFixture(row as Parameters<typeof withDebtReserveFixture>[0])
  return { suppliedUsd: shown.suppliedUsd, availableUsd: shown.availableUsd, utilizationPct: shown.utilizationPct }
}

/** A collateral market's pair, as the Borrow list names it ("cbBTC / WETH", ETH as WETH, never "cbBTC/WETH LP"). */
const collateralName = (row: ListRow) => formatBorrowPairLabel({ name: (row.name ?? row.symbol ?? "").replace(/\s+LPs?$/i, "").trim() })

/** ETH and WETH, BTC and WBTC are one token in a pair's name. */
const plainToken = (token: string) => token.toLowerCase().replace(/^w(eth|btc)$/, "$1")

/** Words that ask about what is pledged, in the app's languages. */
const COLLATERAL_WORDS =
  /\b(?:lps?|collateral\w*|pledg\w*|ltv)\b|(?<!\p{L})(?:garant\p{L}*|colat\p{L}*|collat\p{L}*|sicherheit\p{L}*|onderpand|teminat\p{L}*|jaminan|agunan|залог\p{L}*|ضمان\p{L}*|जमानत)(?!\p{L})|抵押|担保|擔保|담보/iu

/** The LPs each Spoke accepts, with their Max LTV as the Borrow list writes it ("WETH / cbBTC (Max LTV 77.5%)"). */
function collateralsBySpoke(list: readonly ListRow[]): Map<string, string[]> {
  const spokes = new Map<string, Set<string>>()
  for (const row of list) {
    if (row.scope !== "pool" || !row.spokeId || !(row.name ?? row.symbol)) continue
    const ltv = num(row.maxLtvPct)
    const names = spokes.get(row.spokeId) ?? new Set<string>()
    names.add(text(`${collateralName(row)}${ltv ? ` (Max LTV ${Math.round(ltv * 10) / 10}%)` : ""}`))
    spokes.set(row.spokeId, names)
  }
  return new Map([...spokes].map(([id, names]) => [id, [...names].slice(0, SANDBOX_SNAPSHOT_LIMITS.rows)]))
}

/** The Earn list's count and totals on each Earn row, over every market whatever rows are sent. */
function withListTotals(rows: readonly SandboxMarketRow[]): SandboxMarketRow[] {
  const earn = rows.filter((row) => row.kind === "earn")
  // A market with no figure leaves the sum short of the page's: no total then.
  const total = (key: "suppliedUsd" | "borrowedUsd") =>
    earn.length && earn.every((row) => row[key] !== undefined) ? earn.reduce((sum, row) => sum + row[key]!, 0) : undefined
  const totals = { listCount: earn.length, ...optional({ listSuppliedUsd: total("suppliedUsd"), listBorrowedUsd: total("borrowedUsd") }) }
  return rows.map((row) => (row.kind === "earn" ? { ...row, ...totals } : row))
}

/** A loop's borrow cost as the Loop page shows it: the base APY and the "+X%" its risk premium adds. */
export function loopBorrowRate(debt: Pick<LoopMarket["debt"], "borrowApy" | "riskPremiumBps">): { borrowApyPct?: number; riskPremiumPct?: number } {
  const { baseApy, premiumLabel } = loopBorrowApyParts(debt.borrowApy, debt.riskPremiumBps)
  const borrowApyPct = pct(baseApy)
  const totalPct = pct(debt.borrowApy)
  return optional({
    borrowApyPct,
    riskPremiumPct: premiumLabel && borrowApyPct !== undefined && totalPct !== undefined ? Math.round((totalPct - borrowApyPct) * 100) / 100 : undefined,
  })
}

/**
 * The Sandbox markets a question goes with, at most the snapshot's row limit: the rows whose tokens it names first
 * (a borrow row by its lowest APY, an Earn row by its highest APY, a Loop by its highest net APY), or, when it names
 * none, the cheapest Borrow Spokes, the best Earn rates and every Loop market. The Spoke's draw cap is its supplied
 * line on the Sandbox ledger, the figure the Spoke distribution table shows.
 */
export function sandboxMarketRowsFor(
  prompt: string,
  list: readonly ListRow[],
  loops: readonly LoopMarket[],
  loopSpokes?: ReadonlyMap<string, LoopSpokeLine>,
  /** False on a chain: its Loop Spokes are not the Sandbox ledger's three. */
  sandboxLoopSpokes = true,
): SandboxMarketRow[] {
  // Each Spoke by the name its Borrow section shows (`spokeSectionLabel(spokeName)`). A pool's venue label is its DEX on
  // a chain: every Sepolia Spoke read "Uniswap v4" (24 Dec QA).
  const spokeNames = new Map<string, string>()
  for (const row of list) {
    const name = row.spokeName?.trim() ? borrowSpokeName(row.spokeName) : row.venueLabel
    if (row.scope === "pool" && row.spokeId && name && !spokeNames.has(row.spokeId))
      spokeNames.set(row.spokeId, name.replace(/\s+LPs?$/i, "").trim())
  }
  let rows: SandboxMarketRow[] = []
  const lpsBySpoke = COLLATERAL_WORDS.test(prompt) ? collateralsBySpoke(list) : null
  const rates = list.some((row) => row.scope === "asset") ? borrowListRates(list) : new Map<string, never>()
  for (let row of list) {
    if (!row.slug || !row.symbol) continue
    const { slug, symbol } = row
    if (row.scope === "asset") {
      // The draw cap, available and utilization its page shows: on a test network, after its Hub's shown usage
      // (`withDebtReserveFixture`, as `borrowAssetFromSnapshot`). The rate is the list's own (`rates`).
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
        ...optional({
          borrowApyPct: num(rate?.apyPct),
          // Hidden below +0.01%, as the Borrow list's green "+X%" is (`riskPremiumLabel`).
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
    // The Loop page's Borrow APY: the base rate and the green "+X%" this market's risk premium adds (`loopBorrowApyParts`),
    // never the total in one figure (23 Dec deep dive: Ask AI said 6.32% where the Loop page read 5.02% +1.30%).
    const borrowRate = loopBorrowRate(market.debt)
    rows.push({
      kind: "loop",
      name: text(market.pairLabel),
      slug: text(market.id),
      ...(spoke ? { spoke } : {}),
      ...optional({
        // The Loop list's own headline: the Net APY at the leverage it states beside it (ETH / USDT 83.10% at 2.55×).
        netApyPct: pct(market.netApyAtMax),
        targetLeverage: num(market.targetLeverage) !== undefined ? Math.round(market.targetLeverage! * 100) / 100 : undefined,
        openingLeverage: num(loopOpeningLeverage(market)),
        debtPriceUsd: num(market.debt.priceUsd),
        // A Loop quotes its borrow cost as an APY (loop-markets.ts converts the Spoke's APR), so it is sent as one.
        ...borrowRate,
        // What the Loop page shows: this market's own borrowed, of its Loop Spoke's draw cap.
        borrowedUsd: num(spokeLine?.loopBorrowedUsd),
        drawCapUsd: num(spokeLine?.drawCapUsd),
        availableUsd: num(market.availableLiquidityUsd),
        utilizationPct: num(market.utilizationPct),
        maxLeverage: num(market.maxLeverage),
        // The Loop page's Max LTV (its collateral factor, one decimal as formatLtvPct writes it): "its Max LTV isn't
        // provided" (23 Dec review).
        maxLtvPct: num(market.collateralFactor) !== undefined && market.collateralFactor > 0 ? Math.round(market.collateralFactor * 1000) / 10 : undefined,
        liquidationThresholdPct:
          num(market.liquidationThreshold) !== undefined && market.liquidationThreshold! > 0 ? Math.round(market.liquidationThreshold! * 1000) / 10 : undefined,
      }),
    })
  }
  rows = withListTotals(rows)
  const words = new Set(prompt.toLowerCase().split(/[^a-z0-9.]+/).filter(Boolean))
  // A question about borrowing against a named LP leads with that LP's own rates.
  const collateral = collateralRowsFor(prompt, list, words, spokeNames)
  // Within a kind, the best rate first (the lowest borrow APY, the highest supply APY, the highest Loop net APY); the
  // server ranks kinds itself.
  const KIND_ORDER = { borrow: 0, earn: 1, loop: 2, umbrella: 3 } as const
  const rate = (row: SandboxMarketRow) =>
    // An Earn market pays its base APY and its premium: "best deposit APY" named USDC at 2.42% + 0.55% over 2.41% + 0.98%.
    row.kind === "earn" ? -((row.supplyApyPct ?? 0) + (row.riskPremiumPct ?? 0)) : row.kind === "loop" ? -(row.netApyPct ?? -Infinity) : (row.borrowApyPct ?? row.borrowAprPct ?? Infinity)
  const best = (a: SandboxMarketRow, b: SandboxMarketRow) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || rate(a) - rate(b)
  // The kind the question asks about leads: "the Earn APY of USDC, WETH and GHO" sent 34 Spokes and lost WETH's Earn
  // row (ETH on Earn) under the 40-row cut (23 Dec review).
  const asked = prompt.toLowerCase()
  const wanted: SandboxMarketRow["kind"] | null = /\b(?:loops?|looping|leverage)\b/.test(asked)
    ? "loop"
    : /\b(?:borrow\w*|debt|loans?|spokes?)\b/.test(asked) || BORROW_WORDS.test(asked)
      ? "borrow"
      : /\b(?:earn\w*|yields?|supply|supplying|deposit\w*|lend\w*)\b/.test(asked) || DEPOSIT_WORDS.test(asked)
        ? "earn"
        : null
  const lead = (row: SandboxMarketRow) => (wanted && row.kind === wanted ? 1 : 0)
  // "The best Loop", "the top Earn rate": ranked over every market of that kind, never only the ones holding a token the
  // question also names (23 Dec review: "best Loop" said USDC / WETH 17.85% while the Loop page's top was USDT / WETH
  // 20.12%).
  const everyOfKind =
    wanted && SUPERLATIVE.test(asked) && ranksWholeKind(wanted, rows, words) ? rows.filter((row) => row.kind === wanted).sort(best) : []
  // A question about one collateral market ("borrowing GHO against my GHO / USDC LP") is answered with that market's
  // rows alone: a 32-row table of every GHO and USDC Spoke buried it (23 Dec review).
  if (collateral.length && !everyOfKind.length && namesPairAsMarket(asked, collateral[0]!.collateral!)) {
    const loopsOfPair = wanted === "loop" ? rows.filter((row) => row.kind === "loop" && samePair(row.name, collateral[0]!.collateral!)) : []
    // One question can ask of a pool and of a deposit ("GHO deposit APY? And the GHO / USDC market: total pledged?"):
    // without the token's Earn row the answer said Avana has no GHO Earn market.
    const earnOfNamed = asksDepositRate(asked) ? rows.filter((row) => row.kind === "earn" && score([row.name.toLowerCase()], words) >= 2) : []
    return [...collateral, ...loopsOfPair, ...earnOfNamed].slice(0, SANDBOX_SNAPSHOT_LIMITS.rows)
  }
  const scored = rows
    .map((row) => ({ row, score: score(row.kind === "loop" ? symbolsOf(row.name) : [row.name.toLowerCase()], words) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => lead(b.row) - lead(a.row) || b.score - a.score || best(a.row, b.row))
  // A question naming no token at all gets the best of every kind below, the whole Loop list included.
  if (scored.length) {
    const room = SANDBOX_SNAPSHOT_LIMITS.rows - collateral.length - everyOfKind.length
    const kept = scored.filter((entry) => !everyOfKind.includes(entry.row)).slice(0, Math.max(0, room)).map((entry) => entry.row)
    // A token's Earn rows always go, every token's: "the USDC supply APY" must never lose it behind 16 USDC Spokes and
    // 3 Loops, nor GHO's behind USDC's ("GHO has no deposit APY listed", 23 Dec review).
    const earn = scored
      .filter((entry) => entry.row.kind === "earn" && entry.score >= (wanted === "earn" ? 1 : 2) && !kept.includes(entry.row) && !everyOfKind.includes(entry.row))
      .map((entry) => entry.row)
    const named = earn.length ? [...kept.slice(0, Math.max(0, kept.length - earn.length)), ...earn] : kept
    return [...collateral, ...everyOfKind, ...named].slice(0, SANDBOX_SNAPSHOT_LIMITS.rows)
  }
  const top = (kind: SandboxMarketRow["kind"], count: number) => rows.filter((row) => row.kind === kind).sort(best).slice(0, count)
  // A question about Earn gets every Earn market, as the Earn page lists them.
  if (wanted === "earn") return [...top("earn", rows.length), ...top("borrow", 12), ...top("loop", 20)].slice(0, SANDBOX_SNAPSHOT_LIMITS.rows)
  // Every Loop market (20) goes, so "the highest net APY" is read from the whole list, not the cheapest few.
  return [...top("borrow", 12), ...top("earn", 8), ...top("loop", 20)].slice(0, SANDBOX_SNAPSHOT_LIMITS.rows)
}

/** One Earn market as the Earn list shows it. */
function earnRow(listRow: ListRow): SandboxMarketRow {
  // The Earn page's figures: on a test network, its Hub's shown rates (`withLendFixture`, as `lendMarketFromSnapshot`).
  const row = withLendFixture(listRow as Parameters<typeof withLendFixture>[0]) as ListRow
  return {
    kind: "earn",
    name: text(row.symbol ?? ""),
    slug: text(row.slug ?? ""),
    ...optional({
      // The Earn list's figures: the base Deposit APY, and the green "+X%" on top (hidden below +0.01%).
      supplyApyPct: row.supplyApyPct != null && Number.isFinite(row.supplyApyPct) ? earnApyFigures(row.supplyApyPct, row.riskPremiumApyPct).baseApyPct : undefined,
      riskPremiumPct: earnPremiumPct(row.riskPremiumApyPct),
      suppliedUsd: num(row.suppliedUsd),
      borrowedUsd: num(row.borrowedUsd),
      availableUsd: num(row.availableUsd),
      utilizationPct: num(row.utilizationPct),
    }),
  }
}

/** Every Earn market as the Earn list shows it, whatever the question (`SandboxSnapshot.earnMarkets`). */
export function earnMarketRows(list: readonly ListRow[]): SandboxMarketRow[] {
  return withListTotals(list.filter((row) => row.scope === "lend" && row.slug && row.symbol).map(earnRow))
    .sort((a, b) => (b.suppliedUsd ?? 0) - (a.suppliedUsd ?? 0))
    .slice(0, SANDBOX_SNAPSHOT_LIMITS.rows)
}

/** A deposit of the visitor's own, by its token and its value in USD at the price the app shows. */
export type OwnEarnDeposit = { symbol: string; valueUsd: number }

/**
 * The Earn list's totals for each market, as the Earn page builds them (`withOwnDeposits` over the captured list the
 * server reads): the captured market's deposits and available liquidity plus the visitor's own deposits, with what is
 * borrowed kept, so utilization eases. The rates stay the tab's own (`withLendRates`). The card read the tab's moving
 * ledger instead (24 Dec QA: rETH $1.83M / 90.69% in Ask AI beside $1.87M / 88% on /earn).
 */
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

/** A question for the best of a kind: ranked over every market of it. */
const SUPERLATIVE = /\b(?:best|top|highest|lowest|cheapest|biggest|largest|most|least|rank\w*)\b/

/**
 * Whether a "best" question is ranked over every market of its kind: always for Loops (a token named elsewhere in the
 * question never narrows them), and for Borrow or Earn when it names no token of that kind ("the best Earn rate"; "the
 * cheapest place to borrow WBTC" stays WBTC's).
 */
function ranksWholeKind(kind: SandboxMarketRow["kind"], rows: readonly SandboxMarketRow[], words: ReadonlySet<string>): boolean {
  if (kind === "loop") return true
  return !rows.some((row) => row.kind === kind && score([row.name.toLowerCase()], words) > 0)
}

const escapeRegExp = (token: string) => token.replace(/[.*+?^${}()|[\]\\]/g, (match) => `\\${match}`)

/**
 * Whether the question names a pair as one market ("the GHO / USDC market", "my GHO-USDC LP", "against GHO and USDC"),
 * not two tokens on their own ("GHO and USDC borrow rates").
 */
function namesPairAsMarket(prompt: string, pair: string): boolean {
  if (/\b(?:lps?|pools?|pair|against|collateral|pledged?)\b/.test(prompt)) return true
  return namesPair(prompt, pair)
}

/** Whether the question writes the pair itself, in either token order, ETH as WETH ("cbBTC/ETH" for WETH / cbBTC). */
function namesPair(prompt: string, pair: string): boolean {
  const [a, b] = symbolsOf(pair).map((token) => escapeRegExp(plainToken(token)))
  if (!a || !b) return false
  return new RegExp(`(?:^|[^a-z0-9])(?:${a}\\s*[/\\-–]\\s*${b}|${b}\\s*[/\\-–]\\s*${a})(?:$|[^a-z0-9])`).test(prompt.replace(/\bw(eth|btc)\b/g, "$1"))
}

/** Whether a Loop pair and a collateral pair hold the same two tokens ("USDC / WETH" and "WETH/USDC"). */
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

/** A Loop market's Spoke line, as `loop:debtSpokeBySlug` reads it. */
type LoopSpokeLine = { loopBorrowedUsd?: number; drawCapUsd?: number }

/**
 * The rows for a backend from before the Loop figures (23 Dec): no net APY, leverage, borrow APY or risk premium field,
 * and a Loop's or Spoke's borrow cost under borrowAprPct, as that backend reads it. Its validator rejects the newer fields.
 */
export function marketRowsForOlderBackend(rows: readonly SandboxMarketRow[]): SandboxMarketRow[] {
  // A collateral's own rate would read there as another Spoke's: those rows stay out.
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
      ...older
    } = row
    // That backend shows one rate, so a Loop sends what it pays in all: its base APY and its premium.
    const loopTotal = row.kind === "loop" && borrowApyPct !== undefined ? Math.round((borrowApyPct + (riskPremiumPct ?? 0)) * 100) / 100 : borrowApyPct
    return row.kind !== "earn" && loopTotal !== undefined ? { ...older, borrowAprPct: loopTotal } : older
  })
}

/** Only the figures that are there: an absent one is left out, never sent as zero. */
function optional<T extends Record<string, number | undefined>>(fields: T): Partial<Record<keyof T, number>> {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as Partial<Record<keyof T, number>>
}

/** The Sandbox's market list as its pages show it: Earn's totals with the visitor's own deposits (`withEarnPageTotals`). */
async function sandboxMarketList(own: readonly OwnEarnDeposit[]): Promise<ListRow[]> {
  const [{ resolveSnapshotQuery, capturedMarketList }, { isOffHubSpokeRow }] = await Promise.all([
    import("@sandbox/app/lib/sandbox-data/snapshot-resolver"),
    import("@sandbox/app/lib/sandbox-data/hub-spoke-ledger"),
  ])
  const [listed, captured] = await Promise.all([resolveSnapshotQuery("markets:listMarketSnapshots"), capturedMarketList()])
  // Exactly the Spokes the Hub pages list: a Solana Spoke lends from no Ethereum Hub, so "the cost to borrow GHO" never
  // lists Raydium or Orca beside the Hub's own Spokes (22 Dec review: 17 GHO rows against the Hub page's 14).
  const list: ListRow[] = Array.isArray(listed) ? listed.filter((row) => !(row?.scope === "asset" && isOffHubSpokeRow(row))) : []
  return withEarnPageTotals(list, Array.isArray(captured) ? (captured as ListRow[]) : [], own)
}

/**
 * The Sandbox markets for a question, read from the Sandbox's own market list (the same reads its Borrow, Earn and
 * Loop pages show). Loaded on the first question, so the Ask AI page carries none of it until then. `own` is the
 * visitor's Earn deposits, which the Earn list's totals include.
 */
export async function sandboxMarketRows(prompt: string, own: readonly OwnEarnDeposit[] = []): Promise<SandboxMarketRow[]> {
  const [{ resolveSnapshotQuery }, { sandboxLoopMarkets }] = await Promise.all([
    import("@sandbox/app/lib/sandbox-data/snapshot-resolver"),
    import("@/app/lib/sandbox-mode/loop-markets"),
  ])
  const [list, multiply] = await Promise.all([sandboxMarketList(own), resolveSnapshotQuery("markets:listMultiplyMarketSnapshots")])
  const loops = sandboxLoopMarkets(Array.isArray(multiply) ? multiply : [])
  // Each Loop's borrowed and its Spoke's draw cap, the Loop page's figures; a failed read leaves them out.
  const lines = await Promise.all(
    loops.map(async (market) => {
      const line = (await resolveSnapshotQuery("loop:debtSpokeBySlug", { slug: market.poolSlug }).catch(() => null)) as LoopSpokeLine | null
      return [market.poolSlug, line ?? {}] as const
    }),
  )
  return sandboxMarketRowsFor(prompt, list, loops, new Map(lines))
}

/** Every Sandbox Earn market as /earn lists it, sent with every question (`SandboxSnapshot.earnMarkets`). */
export async function sandboxEarnMarkets(own: readonly OwnEarnDeposit[] = []): Promise<SandboxMarketRow[]> {
  return earnMarketRows(await sandboxMarketList(own))
}

/** The questions a chain tab sends its market rows with: a rate, a market or a product named. */
const MARKET_QUESTION =
  /\b(?:rates?|apy|apr|borrow\w*|earn\w*|deposit\w*|suppl\w*|lend\w*|loops?|looping|leverage|yields?|costs?|cheapest|premium|markets?|spokes?|pays?|interest|ltv|liquidation|draw cap|utili[sz]ation)\b/i

/**
 * A chain's markets for a question, as its Borrow, Earn and Loop pages show them: the same `markets.listMarketSnapshots`
 * and `loop.markets` reads, through the pages' own functions (the Borrow list's selector and premium range, Earn's and
 * the debt reserves' test-network figures, `loopMarketsFromRows`). The backend's own rows carry the chain's bare APRs:
 * "4.90% APR" for a Spoke Borrow showed at 5.45% APY with a green "+X%" (23 Dec deep dive). None for a question about
 * no market.
 */
export async function chainMarketRows(
  prompt: string,
  read: { list: () => Promise<unknown>; loops: () => Promise<unknown>; umbrella?: () => Promise<readonly UmbrellaStakeRate[]> },
): Promise<SandboxMarketRow[]> {
  // The backend stores no Umbrella figure, so a Sepolia question about them had none to answer with.
  const stakes = /\bumbrella\b/i.test(prompt) && read.umbrella ? umbrellaRows(await read.umbrella().catch(() => [])) : []
  if (asksUmbrellaRates(prompt)) return stakes
  return [...(await productMarketRows(prompt, read)), ...stakes]
}

type UmbrellaStakeRate = { symbol: string; apyPct: number; active: boolean }

/** Umbrella's stake markets as its page lists them, for the tokens that pay a reward APY. */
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
  // In the app's other languages too: a Spanish or French rate question sent no rows at all.
  if (![MARKET_QUESTION, BORROW_WORDS, DEPOSIT_WORDS, RATE_WORDS].some((words) => words.test(prompt))) return []
  const [listed, loopRows] = await Promise.all([read.list(), read.loops().catch(() => [])])
  const list = Array.isArray(listed) ? (listed as ListRow[]) : []
  if (!list.length) return []
  const state = mergeConvexMarketSnapshots(emptyBorrowSystemState(LIST_WALLET, 0), list as unknown as ConvexMarketSnapshot[])
  // As the Loop list hydrates them: each market's debt figures are the Borrow list's for that collateral.
  const loops = Array.isArray(loopRows)
    ? loopMarketsFromRows(loopRows as ServerLoopMarketRow[], (slug) => ({ assets: selectBorrowableAssets(state, LIST_WALLET, slug) }))
    : []
  return sandboxMarketRowsFor(prompt, list, loops, undefined, false)
}
