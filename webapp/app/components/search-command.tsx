"use client"

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import { canFocusTypingOnOpen } from "@/app/lib/ui/typing-focus"
import { useRouter } from "next/navigation"
import { ArrowUpRight, BadgeDollarSign, Compass, Layers3, Repeat, Search, Sparkles, TrendingUp } from "@/app/components/icons"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { SEARCH_MODAL_CLASS } from "./search-modal-class"
import { registerSearchShortcut } from "./search-shortcut"
import { SearchTrigger } from "./search-trigger"
import { useOneOverlay } from "./site-chrome/one-overlay"
import { useSlidingIndicator } from "@/app/components/motion/use-sliding-indicator"
import { triggerPageLoading } from "@/app/lib/page-loading"
import { borrowAssetDetailPath } from "@/app/lib/borrow-routes"
import { heroVenueLabel } from "@/app/components/hero-contract-line"
import type { BorrowAssetVisual } from "@/app/lib/borrow-market-rows"
import {
  borrowApyFigures,
  borrowablePremiumLabel,
  borrowSpokeName,
  formatBorrowPairLabel,
  formatLtvPct,
  riskPremiumLabel,
} from "@/app/lib/borrow-market-rows"
import { formatApy, formatMultiple, formatPercent, localizeFigureLabel } from "@/app/lib/format"
import { TOKEN_ICON_TABLE_PX } from "@/app/lib/token-icon-sizes"
import { cn } from "@/lib/utils"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { rankResults } from "@/app/lib/search-ranking"
import { useCurrency } from "@/app/lib/currency/use-currency"
import {
  useBorrowSessionContextOptional,
  useLendSessionContextOptional,
} from "@/app/lib/avana-session/avana-sessions-context"
import type { LendMarket } from "@/app/lib/lend-system/model"
import type { LoopMarket } from "@/app/lib/loop-system/types"
import { loopQuotedLeverage } from "@/app/lib/loop-system/leverage-limits"
import { getTokenIconMeta } from "@/app/lib/token-icons"
import type { BorrowableAsset } from "@/app/lib/borrow-market-rows"
import { earnMarketApyFigures } from "@/app/lib/lend-system/earn-apy"
import { sizedLocalIconSrc } from "@/app/lib/local-asset-icons"
import { fetchSearchIndex, readyClientSearchIndex, searchIndexNetworkKey } from "@/app/lib/search/search-index-client"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import type { SearchIndex, SearchPoolRow } from "@/app/lib/search/search-index-server"

type SearchTab = "all" | "pools" | "borrow" | "lend" | "loops"

type SearchResult = {
  id: string
  /** "pages": one of the app's own pages, listed first when the query names it. */
  tab: Exclude<SearchTab, "all"> | "pages"
  title: string
  subtitle: string
  eyebrow: string
  metric: string
  /** The green "+X%" under the rate: what risk premiums add, as the Borrow and Earn rows show it. */
  metricNote?: string
  href: string
  keywords: string
  /** A token's or a pool's icons; a page has none (it shows the compass). */
  visual?: BorrowAssetVisual | [BorrowAssetVisual, BorrowAssetVisual]
}

/**
 * The app's pages, found by name (checklist 92: "portfolio", "rewards" and "umbrella" found nothing). `keywords` are
 * other words a reader may type for the page.
 */
export const SEARCH_PAGES: ReadonlyArray<{ id: string; name: string; href: string; keywords?: readonly string[] }> = [
  { id: "trade", name: "Trade", href: "/", keywords: ["home"] },
  { id: "swap", name: "Swap", href: "/swap", keywords: ["exchange"] },
  { id: "earn", name: "Earn", href: "/earn", keywords: ["lend", "deposit"] },
  { id: "borrow", name: "Borrow", href: "/borrow" },
  { id: "loop", name: "Loop", href: "/loop", keywords: ["leverage"] },
  { id: "portfolio", name: "Portfolio", href: "/portfolio", keywords: ["dashboard"] },
  { id: "rewards", name: "Rewards", href: "/rewards", keywords: ["ava", "points"] },
  { id: "umbrella", name: "Umbrella", href: "/umbrella", keywords: ["stake", "safety"] },
  { id: "activity", name: "Activity", href: "/activity", keywords: ["history"] },
  { id: "ask", name: "Ask AI", href: "/ask", keywords: ["chat", "assistant"] },
  { id: "support", name: "Support Center", href: "/support-center", keywords: ["help", "faq"] },
]

/**
 * The pages a query names: a word of the page's name (in English or the reader's language) or one of its keywords that
 * starts with the query. Two letters at least, so a pair or symbol being typed ("e" of "eth") lists no page.
 */
export function matchSearchPages(normalizedQuery: string, t: (key: string) => string): SearchResult[] {
  const query = normalizedQuery.trim().toLowerCase()
  if (query.length < 2) return []
  const startsAWord = (text: string) =>
    text.toLowerCase().startsWith(query) || text.toLowerCase().split(/\s+/).some((word) => word.startsWith(query))
  return SEARCH_PAGES.filter(
    (page) => startsAWord(page.name) || startsAWord(t(page.name)) || (page.keywords ?? []).some(startsAWord),
  ).map((page) => ({
    id: `page:${page.id}`,
    tab: "pages",
    title: t(page.name),
    subtitle: page.href,
    eyebrow: "",
    metric: "",
    href: page.href,
    keywords: "",
  }))
}

const TABS: Array<{ id: SearchTab; label: string }> = [
  { id: "all", label: "All" },
  { id: "pools", label: "Pools" },
  { id: "borrow", label: "Borrow" },
  { id: "lend", label: "Earn" },
  { id: "loops", label: "Loop" },
]

function SearchResultImage({ src }: { src: string }) {
  return (
    // Results stay usable even while icons are loading on a slow connection.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={sizedLocalIconSrc(src, 32)}
      alt=""
      width={TOKEN_ICON_TABLE_PX}
      height={TOKEN_ICON_TABLE_PX}
      loading="lazy"
      decoding="async"
      className="size-full object-contain"
    />
  )
}

type SearchSessions = {
  borrow: ReturnType<typeof useBorrowSessionContextOptional>
  lend: ReturnType<typeof useLendSessionContextOptional>
}

/** The results from the sessions, else the server's index (the header sits above the session providers). Loop markets always come from the index. */
function resultsFromIndex(
  index: SearchIndex | null,
  sessions: SearchSessions,
  formatCompactCurrency: (usd: number) => string,
  t: (key: string) => string,
): SearchResult[] {
  const pools = sessions.borrow ? sessions.borrow.marketSummaries : (index?.pools ?? [])
  const assets = sessions.borrow ? sessions.borrow.borrowableAssets : (index?.assets ?? [])
  const lendMarkets = sessions.lend ? Object.values(sessions.lend.state.markets) : (index?.lendMarkets ?? [])
  return getSearchResults(formatCompactCurrency, t, pools, assets, lendMarkets, index?.loopMarkets ?? [])
}

function getSearchResults(
  formatCompactCurrency: (usd: number) => string,
  t: (key: string) => string,
  hydratedPools: SearchPoolRow[],
  hydratedAssets: BorrowableAsset[],
  lendMarkets: LendMarket[],
  loopMarkets: LoopMarket[] = [],
): SearchResult[] {
  // Pools, borrowable assets and Lend markets come from the session state, which holds the
  // markets services/convex reports, so the search box shows the same numbers as the lists.
  // Every row goes in: the dialog ranks them and caps each group after (a cap here hid 3 of Sepolia's 4 USDC / USDT
  // pools and every v4 pool, 23 Dec).
  const poolResults = hydratedPools.map((pool) => ({
    id: `pool-${pool.id}`,
    tab: "pools" as const,
    title: formatBorrowPairLabel(pool),
    // Label the pool's swap fee TIER explicitly ("0.30% pool fee") so it reads
    // distinctly from the annualized borrow "Fees" APR shown on borrow tables / Explore.
    // Parts that are empty (a pool with no fee tier) are left out, so the line never shows "/ /". The figure comes
    // first: a phone's one-line sub-line cut off before it ("Uniswap v2 LPs / 0.30% pool fee / …").
    subtitle: [
      poolAvailableLabel(pool, formatCompactCurrency, t),
      pool.feeTier.includes("%") ? `${localizeFigureLabel(pool.feeTier)} ${t("pool fee")}` : pool.feeTier,
      pool.venue,
    ]
      .filter((part) => part && part.trim())
      .join(" / "),
    eyebrow: "Collateral pool",
    // The collateral factor under the name the pool page gives it (R5#8).
    metric: `${formatLtvPct(pool.ltv)} ${t("Max LTV")}`,
    href: `/borrow/collateral/${pool.id}`,
    keywords: `${pool.name} ${pool.venue} ${pool.spoke} collateral lp pool liquidity ${pool.borrowableTokens
      .map((token) => token.symbol)
      .join(" ")}`,
    visual: pool.visuals,
  }))

  // One row per asset as it reads: each Spoke lists USDC as its own asset with the same name, figures and rate, and
  // search showed seven identical USDC rows (Sepolia run, 20 Dec 2026).
  // Its Spoke's name goes on each row: one asset is borrowed from many Spokes, and "gho" listed twelve rows that
  // differed only in their figures. The name is the asset's own label, else that of a pool on the same Spoke.
  const venueBySpoke = new Map(
    hydratedPools.map((pool) => [String(pool.spoke).toLowerCase(), pool.spokeName || pool.spokeLabel || pool.venue]),
  )
  // Named as Borrow names the Spoke (B13: "Uniswap v4 Dynamic Blue-chip", never the listing's "Loop" beside it).
  const spokeName = (asset: BorrowableAsset) =>
    borrowSpokeName(heroVenueLabel(asset.contextLabel, venueBySpoke.get(asset.spokeId.toLowerCase())) ?? "")
  const borrowResults = searchBorrowAssets(hydratedAssets).map((asset) => ({
    id: `borrow-${asset.id}`,
    tab: "borrow" as const,
    title: asset.name,
    // The figure first, so a phone's one-line sub-line keeps it. The Hub's id ("ethereum", R5#7) is left out: the
    // header's network switch already names the network.
    subtitle: [`${formatCompactCurrency(asset.availableUsd)} ${t("available")}`, asset.symbol, spokeName(asset)]
      .filter((part) => part && part.trim())
      .join(" / "),
    eyebrow: "Borrow asset",
    // The rate as the Borrow rows quote it: an APY with the collateral risk premium's green "+X%".
    ...borrowMetric(asset),
    href: borrowAssetDetailPath(asset.id),
    keywords: `${asset.id} ${asset.symbol} ${asset.name} borrow debt credit asset`,
    visual: asset.visual,
  }))

  const lendResults = lendMarkets.map((market) => ({
    id: `lend-${market.marketId}`,
    tab: "lend" as const,
    title: market.asset.name,
    subtitle: `${formatPercent(market.utilization * 100)} ${t("utilization")} / ${t("{symbol} Earn market").replace("{symbol}", market.asset.symbol)}`,
    eyebrow: "Deposit asset",
    // The Earn row's two figures (`earnApyFigures`): the base Deposit APY, and the green "+X%" risk premiums add on top.
    metric: `${formatApy(earnMarketApyFigures(market).baseApyPct)} APY`,
    ...premiumNote(earnMarketApyFigures(market).premiumApyPct),
    href: `/earn/assets/${market.marketId}`,
    keywords: `${market.marketId} ${market.asset.symbol} ${market.asset.name} lend deposit supply yield apy`,
    visual: tokenVisual(market.asset.symbol),
  }))

  const loopResults = loopMarkets.map((market) => ({
    id: `loop-${market.id}`,
    tab: "loops" as const,
    title: market.pairLabel,
    // The leverage the Loop list and the market page show beside this Net APY (`loopQuotedLeverage`), never the public
    // cap: search read "Max 10.00×" beside the list's 5.50× (B4, 23 Dec).
    subtitle: [`${t("Debt")} ${market.debt.symbol}`, `${t("Leverage")} ${formatMultiple(loopQuotedLeverage(market))}`].join(
      " / ",
    ),
    eyebrow: "Loop",
    metric: `${formatApy(market.netApyAtMax * 100)} ${t("Net APY")}`,
    href: `/loop/markets/${market.id}`,
    keywords: `${market.id} ${market.pairLabel} ${market.token0.symbol} ${market.token1.symbol} ${market.debt.symbol} loop leverage multiply`,
    visual: [tokenVisual(market.token0.symbol), tokenVisual(market.token1.symbol)] as [BorrowAssetVisual, BorrowAssetVisual],
  }))

  return [...poolResults, ...borrowResults, ...lendResults, ...loopResults]
}

/**
 * The borrow rows search lists: every row of Borrow → Borrowable, one per asset per Spoke (its Spoke's name is on the
 * row). Nothing is left out: a filter that hid the Solana Spokes, and a key built from the row's figures, listed 12 of
 * Sandbox's 17 GHO rows (Meteora DAMM V2, Meteora DLMM, Orca Stablecoins, PumpSwap and Raydium Concentrated missing,
 * 23 Dec). Only a repeat of the same asset id is dropped.
 */
export function searchBorrowAssets(assets: readonly BorrowableAsset[]): BorrowableAsset[] {
  const seen = new Set<string>()
  return assets.filter((asset) => {
    const key = asset.id.toLowerCase()
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/**
 * A pool's "$X available": "Available to borrow" as its page's Collateral section opens on it (the index's
 * `availableToBorrowUsd`). Left out when the bands could not say: the Spoke's borrow cap or pledged less borrowed
 * read far above the page's figure (R5#1, R2#8).
 */
function poolAvailableLabel(
  pool: SearchPoolRow,
  formatCompactCurrency: (usd: number) => string,
  t: (key: string) => string,
): string | null {
  const usd = pool.availableToBorrowUsd
  return usd != null && Number.isFinite(usd) ? `${formatCompactCurrency(usd)} ${t("available")}` : null
}

/** A green "+X%" note, left out at no premium (the rows' `riskPremiumLabel`). */
function premiumNote(addedPct: number | null | undefined): { metricNote?: string } {
  const label = riskPremiumLabel(addedPct)
  return label ? { metricNote: label } : {}
}

/** A borrow asset's rate as its Borrow row shows it: the APY (`borrowApyFigures`) and the premium's "+X%". */
function borrowMetric(asset: BorrowableAsset): { metric: string; metricNote?: string } {
  const rate = borrowApyFigures(asset.borrowApr, asset.riskPremiumAprPct)
  // The list's own label: one collateral's "+X%", or the range across the Spoke's collaterals.
  const premium = borrowablePremiumLabel(asset)
  return { metric: `${formatApy(rate.apyPct)} APY`, ...(premium ? { metricNote: premium } : {}) }
}

/** A token's search visual with its real icon (initials only when the app has no icon for it). */
function tokenVisual(symbol: string): BorrowAssetVisual {
  const meta = getTokenIconMeta(symbol)
  return {
    symbol: meta.symbol,
    shortLabel: meta.symbol.slice(0, 2),
    bgClass: meta.bgClass ?? "bg-muted",
    textClass: meta.textClass ?? "text-foreground",
    iconUrl: meta.iconUrl,
  }
}

function TokenAvatar({ visual }: { visual: BorrowAssetVisual }) {
  return (
    <span
      className={cn(
        "flex size-8 shrink-0 items-center justify-center text-[10px] font-medium",
        visual.iconUrl ? undefined : cn("overflow-hidden rounded-full", visual.bgClass, visual.textClass),
      )}
    >
      {visual.iconUrl ? <SearchResultImage src={visual.iconUrl} /> : visual.shortLabel}
    </span>
  )
}

function PoolAvatar({ visuals }: { visuals: [BorrowAssetVisual, BorrowAssetVisual] }) {
  return (
    <span className="relative flex h-9 w-11 shrink-0 items-center">
      <span
        className={cn(
          "absolute left-0 flex size-8 items-center justify-center",
          visuals[0].iconUrl
            ? undefined
            : cn("overflow-hidden rounded-full ring-2 ring-background", visuals[0].bgClass, visuals[0].textClass),
        )}
      >
        {visuals[0].iconUrl ? (
          <SearchResultImage src={visuals[0].iconUrl} />
        ) : (
          <span className="text-[9px] font-medium">{visuals[0].shortLabel}</span>
        )}
      </span>
      <span
        className={cn(
          "absolute left-5 flex size-8 items-center justify-center",
          visuals[1].iconUrl
            ? undefined
            : cn("overflow-hidden rounded-full ring-2 ring-background", visuals[1].bgClass, visuals[1].textClass),
        )}
      >
        {visuals[1].iconUrl ? (
          <SearchResultImage src={visuals[1].iconUrl} />
        ) : (
          <span className="text-[9px] font-medium">{visuals[1].shortLabel}</span>
        )}
      </span>
    </span>
  )
}

function ResultIcon({ result }: { result: SearchResult }) {
  if (!result.visual) {
    // A page: the section's compass in a token's round 32px box.
    return (
      <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-field-bottom text-muted-foreground">
        <Compass className="h-4 w-4" />
      </span>
    )
  }
  if (Array.isArray(result.visual)) {
    return <PoolAvatar visuals={result.visual} />
  }

  return <TokenAvatar visual={result.visual} />
}

// Uniswap's search: the last results you opened, as chips over the list.
const RECENT_KEY = "avana.search.recent"
const RECENT_LIMIT = 5

function readRecentIds(): string[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(RECENT_KEY) ?? "[]")
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string").slice(0, RECENT_LIMIT) : []
  } catch {
    return []
  }
}

function rememberRecent(id: string) {
  // The recent chips are markets: a page opened from search keeps them.
  if (id.startsWith("page:")) return
  try {
    const next = [id, ...readRecentIds().filter((item) => item !== id)].slice(0, RECENT_LIMIT)
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(next))
  } catch {
    // Private mode: recent chips are a convenience only.
  }
}

const SECTION_TITLES: Record<SearchResult["tab"], string> = {
  pages: "Pages",
  pools: "Pools to use as collateral",
  borrow: "Assets to borrow",
  lend: "Assets to deposit",
  loops: "Loop",
}

function SectionIcon({ tab }: { tab: SearchResult["tab"] }) {
  if (tab === "pages") return <Compass className="h-3.5 w-3.5" />
  if (tab === "pools") return <Layers3 className="h-3.5 w-3.5" />
  if (tab === "borrow") return <BadgeDollarSign className="h-3.5 w-3.5" />
  if (tab === "loops") return <Repeat className="h-3.5 w-3.5" />
  return <Sparkles className="h-3.5 w-3.5" />
}

/**
 * The phone keyboard's height over the page, with the visible screen's height ("" when no keyboard covers it). A
 * phone's keyboard covers the bottom of the screen without resizing the page, so the bottom sheet's results sat under
 * it; the sheet rides on top of it instead (globals.css `[data-search-dialog]`). A browser that resizes the page for
 * its keyboard reads 0, and the sheet stays where it is.
 */
export function searchKeyboardInset(): string {
  const viewport = window.visualViewport
  if (!viewport) return ""
  const covered = Math.round(window.innerHeight - viewport.height - viewport.offsetTop)
  return covered > 0 ? `${covered}:${Math.round(viewport.height)}` : ""
}

function subscribeVisualViewport(onChange: () => void): () => void {
  const viewport = window.visualViewport
  if (!viewport) return () => {}
  viewport.addEventListener("resize", onChange)
  viewport.addEventListener("scroll", onChange)
  return () => {
    viewport.removeEventListener("resize", onChange)
    viewport.removeEventListener("scroll", onChange)
  }
}

/** The sheet's lift while its field has the caret: the keyboard's height under it, the visible screen over it. */
function keyboardSheetStyle(inset: string): React.CSSProperties | undefined {
  if (!inset) return undefined
  const [covered, visible] = inset.split(":")
  return {
    ["--search-keyboard" as string]: `${covered}px`,
    ["--search-visible-height" as string]: `${visible}px`,
  } as React.CSSProperties
}

/** Its results are normally there within a moment of the press: only a read that takes over a second says it is loading. */
function SlowResultsNote() {
  const { t } = useTranslation()
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    const id = window.setTimeout(() => setSlow(true), 1_000)
    return () => window.clearTimeout(id)
  }, [])
  return (
    <div className="flex min-h-[400px] items-center justify-center px-5 py-12 text-center" aria-busy="true">
      {slow ? (
        <div>
          <p className="text-[15px] font-medium text-foreground">{t("Loading results")}</p>
          <p className="mt-1 text-[13px] text-muted-foreground">
            {t("Preparing pools, borrow assets, and deposit assets.")}
          </p>
        </div>
      ) : null}
    </div>
  )
}

/** A key in the palette's footer hints. */
const SEARCH_KEY_CLASS =
  "inline-flex h-5 min-w-5 items-center justify-center rounded-[5px] border border-border bg-background px-1 font-sans text-[11px] leading-none text-muted-foreground"

export function SearchCommand({
  iconOnly = false,
  tone = "nav",
  initialOpen = false,
}: { iconOnly?: boolean; tone?: "nav" | "brand" | "header"; initialOpen?: boolean } = {}) {
  const router = useRouter()
  const { t } = useTranslation()
  const { compact } = useCurrency()
  const borrowSession = useBorrowSessionContextOptional()
  const lendSession = useLendSessionContextOptional()
  const [open, setOpen] = useState(initialOpen)
  // One popup at a time: opening search closes the phone menu or a wallet panel in the same frame.
  const overlay = useOneOverlay(open, () => setOpen(false))
  // Set when a press on the header closed search: the control pressed keeps the focus.
  const headerPress = useRef(false)
  const [query, setQuery] = useState("")
  const [activeTab, setActiveTab] = useState<SearchTab>("all")
  const tabPill = useSlidingIndicator<HTMLDivElement>(open ? activeTab : null)
  // Opens on its results: the page read the index while idle, and a session's own markets need no read at all.
  const [results, setResults] = useState<SearchResult[] | null>(() => {
    const ready = readyClientSearchIndex()
    return ready ? resultsFromIndex(ready, { borrow: borrowSession, lend: lendSession }, compact, t) : null
  })
  const [loadingResults, setLoadingResults] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)
  // The highlighted result's soft pill glides from row to row, with the pointer or the arrow keys.
  const rowPill = useSlidingIndicator<HTMLDivElement>(open ? `${activeTab}:${query}:${activeIndex}:${results?.length ?? -1}` : null)
  const activeItemRef = useRef<HTMLButtonElement | null>(null)
  const [recentIds, setRecentIds] = useState<string[]>([])
  useEffect(() => {
    if (open) setRecentIds(readRecentIds())
  }, [open])

  const loadResults = useCallback(async () => {
    if (results || loadingResults) {
      return
    }

    setLoadingResults(true)

    try {
      const key = searchIndexNetworkKey()
      const index = await fetchSearchIndex()
      // A read that lands after a network switch belongs to the old network: it is dropped, the next open reads again.
      if (key !== searchIndexNetworkKey()) return
      setResults(resultsFromIndex(index, { borrow: borrowSession, lend: lendSession }, compact, t))
    } finally {
      setLoadingResults(false)
    }
  }, [borrowSession, compact, lendSession, loadingResults, results, t])

  // A network switch lands in place (the header stays mounted): the old network's results are dropped and the
  // current network's index is read, so Sepolia never lists Sandbox markets.
  const networkMode = useNetworkMode()
  const shownNetwork = useRef(networkMode)
  useEffect(() => {
    if (shownNetwork.current === networkMode) return
    shownNetwork.current = networkMode
    setResults(null)
  }, [networkMode])

  // A currency change rebuilds the figures; the first render keeps the results it opened on.
  const shownCompact = useRef(compact)
  useEffect(() => {
    if (shownCompact.current === compact) return
    shownCompact.current = compact
    setResults(null)
  }, [compact])

  // "/" and Ctrl/Cmd+K: one listener shared with every other mounted trigger, so a key press opens one palette.
  useEffect(() => {
    return registerSearchShortcut(() => {
      void loadResults()
      setOpen(true)
    })
  }, [loadResults])

  useEffect(() => {
    if (!open) {
      // An empty list is not kept: the next open reads again.
      if (results?.length === 0) setResults(null)
      return
    }

    void loadResults()
  }, [loadResults, open, results])

  const normalizedQuery = query.trim().toLowerCase()
  const resolvedResults = results ?? []
  const resultsPending = results === null

  // Each group with every row it matched (`total`, its badge): only the landing view shows the first few of each.
  const groupedResults = useMemo<Array<[SearchResult["tab"], SearchResult[], number]>>(() => {
    const tabScoped = resolvedResults.filter((result) => activeTab === "all" || result.tab === activeTab)
    const ranked = rankResults(tabScoped, normalizedQuery)
    // A tab or a query lists every match ("gho" read "Assets to borrow 12" of 17, R4#9); the landing view the top 4.
    const groupLimit = activeTab === "all" && !normalizedQuery ? 4 : Number.POSITIVE_INFINITY
    const tabs = ["pools", "borrow", "lend", "loops"] as const
    // With a query, the group holding the best match comes first, so Enter opens it ("gho" opened a USDC/USDT pool).
    const ordered = normalizedQuery
      ? [...tabs].sort((a, b) => {
          const ia = ranked.findIndex((result) => result.tab === a)
          const ib = ranked.findIndex((result) => result.tab === b)
          return (ia < 0 ? Infinity : ia) - (ib < 0 ? Infinity : ib)
        })
      : tabs
    const groups = ordered
      .map((tab) => {
        const matched = ranked.filter((result) => result.tab === tab)
        return [tab, matched.slice(0, groupLimit), matched.length] as [SearchResult["tab"], SearchResult[], number]
      })
      .filter(([, group]) => group.length > 0)
    // A query naming one of the app's pages lists it first, under All; markets follow as before.
    const pages = activeTab === "all" ? matchSearchPages(normalizedQuery, t) : []
    return pages.length > 0 ? [["pages", pages, pages.length] as [SearchResult["tab"], SearchResult[], number], ...groups] : groups
  }, [resolvedResults, activeTab, normalizedQuery, t])

  // Flat list in rendered order, used for keyboard navigation.
  const flatResults = useMemo(() => {
    const next: SearchResult[] = []
    for (const [, group] of groupedResults) {
      next.push(...group)
    }
    return next
  }, [groupedResults])

  // Reset/clamp the active item whenever the visible list changes.
  useEffect(() => {
    setActiveIndex((current) => (flatResults.length === 0 ? 0 : Math.min(current, flatResults.length - 1)))
  }, [flatResults])

  useEffect(() => {
    setActiveIndex(0)
  }, [normalizedQuery, activeTab])

  useEffect(() => {
    activeItemRef.current?.scrollIntoView?.({ block: "nearest" })
  }, [activeIndex])

  // The highlighted result is fetched ahead, so Enter or a press opens it at once: a page not yet loaded left the
  // palette closed on the old page while the new one loaded (Enter on "umbrella", 23 Dec).
  const activeHref = open ? flatResults[activeIndex]?.href : undefined
  useEffect(() => {
    if (activeHref) router.prefetch(activeHref)
  }, [activeHref, router])

  // On a phone, while the field has the caret, the sheet sits on top of the keyboard.
  const [typing, setTyping] = useState(false)
  if (!open && typing) setTyping(false)
  const keyboardInset = useSyncExternalStore(subscribeVisualViewport, searchKeyboardInset, () => "")
  const sheetStyle = open && typing ? keyboardSheetStyle(keyboardInset) : undefined

  const recentResults = useMemo(
    () =>
      recentIds
        .map((id) => resolvedResults.find((result) => result.id === id))
        .filter((result): result is SearchResult => Boolean(result)),
    [recentIds, resolvedResults],
  )
  const showLanding = !normalizedQuery && activeTab === "all"

  const goToResult = (href: string, id?: string) => {
    if (id) rememberRecent(id)
    setOpen(false)
    setQuery("")
    setActiveIndex(0)
    triggerPageLoading()
    router.push(href)
  }

  const handleInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      // Close on a single Escape even when a query is present. Without this the
      // keystroke can be consumed clearing the input first, needing a second press.
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
      setQuery("")
      setActiveIndex(0)
      return
    }
    if (flatResults.length === 0) return
    if (event.key === "ArrowDown") {
      event.preventDefault()
      setActiveIndex((current) => (current + 1) % flatResults.length)
    } else if (event.key === "ArrowUp") {
      event.preventDefault()
      setActiveIndex((current) => (current - 1 + flatResults.length) % flatResults.length)
    } else if (event.key === "Enter") {
      const active = flatResults[activeIndex]
      if (active) {
        event.preventDefault()
        goToResult(active.href, active.id)
      }
    }
  }

  return (
    <>
      {/* `contents`: the wrapper adds no box; it only tells a press on a search trigger from one elsewhere in the header. */}
      <span data-search-trigger="" className="contents">
        <SearchTrigger
          iconOnly={iconOnly}
          tone={tone}
          open={open}
          onClick={() => {
            void loadResults()
            setOpen(true)
          }}
        />
      </span>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          // Opens as a plain dialog (Josue, 22 Dec: no growing-from-the-button animation on search).
          className={SEARCH_MODAL_CLASS}
          // The header stays live under the scrim (globals.css `[data-search-dialog]`): one press on the bell, Settings
          // or the menu closes search and opens that panel (R5#4: the scrim took the press and only closed search).
          data-search-dialog=""
          style={sheetStyle}
          onPointerDownOutside={(event) => {
            const target = event.target
            if (!(target instanceof Element)) return
            // A search trigger keeps the palette open.
            if (target.closest("[data-search-trigger]")) {
              event.preventDefault()
              return
            }
            // Focus goes to the header control pressed, not back to the search trigger.
            if (target.closest("[data-site-header]")) headerPress.current = true
          }}
          onCloseAutoFocus={(event) => {
            if (headerPress.current) {
              headerPress.current = false
              event.preventDefault()
              return
            }
            overlay.onCloseAutoFocus(event)
          }}
          {...overlay.instantProps}
        >
          <DialogTitle className="sr-only">{t("Explore Avana")}</DialogTitle>
          <DialogDescription className="sr-only">
            {t("Search collateral pools, assets to borrow, and assets to deposit.")}
          </DialogDescription>

          <div className="flex items-center gap-3 border-b border-border px-4 py-3">
            <Search className="h-[18px] w-[18px] shrink-0 text-muted-foreground" />
            <input
              // With a mouse the caret is in the field at once; on a phone the keyboard waits for a tap (typing-focus.ts).
              autoFocus={canFocusTypingOnOpen()}
              // A query left from the last open is selected, so typing replaces it ("GHO" + "GHO" read "GHOGHO").
              onFocus={(event) => {
                event.currentTarget.select()
                setTyping(true)
              }}
              onBlur={() => setTyping(false)}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={handleInputKeyDown}
              role="combobox"
              aria-expanded={flatResults.length > 0}
              aria-controls="search-command-results"
              aria-activedescendant={
                flatResults[activeIndex] ? `search-result-${flatResults[activeIndex].id}` : undefined
              }
              placeholder={t("Search by name, symbol, or pool")}
              className="h-8 min-w-0 flex-1 bg-transparent text-[16px] font-normal text-foreground outline-none placeholder:text-muted-foreground"
            />
          </div>

          <div ref={tabPill.containerRef} className="relative flex gap-1 border-b border-border px-3 py-2">
            {/* The active tab's pill slides from tab to tab. */}
            <span
              aria-hidden
              className="sliding-indicator rounded-full bg-field-bottom"
              data-instant={tabPill.instant || undefined}
              style={tabPill.style}
            />
            {TABS.map((tab) => {
              const isActive = tab.id === activeTab
              return (
                <button
                  key={tab.id}
                  type="button"
                  data-active={isActive ? "true" : undefined}
                  onClick={() => setActiveTab(tab.id)}
                  className={cn(
                    "relative rounded-full px-2.5 py-1.5 text-[13px] font-medium transition-colors",
                    isActive ? "text-foreground" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {t(tab.label)}
                </button>
              )
            })}
          </div>

          <div
            ref={rowPill.containerRef}
            id="search-command-results"
            role="listbox"
            className="relative min-h-[430px] max-h-[430px] overflow-y-auto px-2 py-2.5 max-md:min-h-0 max-md:max-h-none max-md:flex-1"
          >
            <span
              aria-hidden
              className="sliding-indicator rounded-radius-md bg-field-bottom"
              data-instant={rowPill.instant || undefined}
              style={rowPill.style}
            />
            {resultsPending ? (
              <SlowResultsNote />
            ) : groupedResults.length > 0 ? (
              <>
              {showLanding && recentResults.length > 0 ? (
                <section className="pb-3">
                  <div className="flex items-center gap-2 px-3 pb-1.5 pt-2 text-[13px] font-medium text-muted-foreground">
                    <span>{t("Recent")}</span>
                    <button
                      type="button"
                      onClick={() => {
                        window.localStorage.removeItem(RECENT_KEY)
                        setRecentIds([])
                      }}
                      className="ml-auto text-[12px] text-muted-foreground hover:text-foreground"
                    >
                      {t("Clear")}
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-2 px-3">
                    {recentResults.map((result) => (
                      <button
                        key={result.id}
                        type="button"
                        onClick={() => goToResult(result.href, result.id)}
                        className="inline-flex h-9 items-center gap-2 rounded-full border border-border pe-3 ps-1 text-[13px] font-medium text-foreground transition-colors hover:bg-hover [&_span.size-8]:size-6 [&>span:first-child]:scale-75"
                      >
                        <ResultIcon result={result} />
                        <span className="-ms-1">{result.title}</span>
                      </button>
                    ))}
                  </div>
                </section>
              ) : null}
              {groupedResults.map(([tab, group, total]) => {
                const trending = showLanding && tab === groupedResults[0]?.[0]
                return (
                <section key={tab} className="pb-3.5">
                  <div className="flex items-center gap-2 px-3 pb-1.5 pt-2 text-[13px] font-medium text-muted-foreground">
                    {trending ? <TrendingUp className="h-3.5 w-3.5" /> : <SectionIcon tab={tab} />}
                    <span>{trending ? t("Trending") : t(SECTION_TITLES[tab])}</span>
                    {/* The group's true count, also where the landing view shows its first few; Trending is a pick, not a count. */}
                    {trending ? null : (
                      <span className="ml-auto rounded-full bg-field-bottom px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-muted-foreground/80">
                        {total}
                      </span>
                    )}
                  </div>
                  <div className="space-y-0.5">
                    {group.map((result) => {
                      const flatIndex = flatResults.indexOf(result)
                      const isActive = flatIndex === activeIndex
                      return (
                        <button
                          key={result.id}
                          id={`search-result-${result.id}`}
                          ref={isActive ? activeItemRef : undefined}
                          role="option"
                          aria-selected={isActive}
                          type="button"
                          onClick={() => goToResult(result.href, result.id)}
                          onMouseMove={() => setActiveIndex(flatIndex)}
                          style={{ ["--i" as string]: flatIndex }}
                          className="group relative flex w-full items-center gap-3 rounded-radius-md px-3 py-2 text-left"
                        >
                          <ResultIcon result={result} />
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-2">
                              <span className="truncate text-[14px] font-medium leading-5 text-foreground">
                                {result.title}
                              </span>
                              {result.eyebrow ? (
                                <span className="hidden shrink-0 rounded-full bg-field-bottom px-2 py-0.5 text-[10px] font-medium text-muted-foreground sm:inline-flex">
                                  {t(result.eyebrow)}
                                </span>
                              ) : null}
                            </span>
                            <span className="block truncate text-[12px] leading-5 text-muted-foreground">
                              {result.subtitle}
                            </span>
                          </span>
                          <span className="flex shrink-0 items-center gap-1.5 text-[12px] font-medium text-muted-foreground group-hover:text-foreground">
                            <span className="flex flex-col items-end">
                              {result.metric}
                              {result.metricNote ? (
                                <span className="text-[11px] leading-4 tabular-nums text-success">{result.metricNote}</span>
                              ) : null}
                            </span>
                            <ArrowUpRight className="h-3.5 w-3.5 opacity-0 transition-opacity group-hover:opacity-100" />
                          </span>
                        </button>
                      )
                    })}
                  </div>
                </section>
                )
              })}
              </>
            ) : (
              <div className="px-5 py-12 text-center">
                <p className="text-[15px] font-medium text-foreground">{t("No results found")}</p>
                <p className="mt-1 text-[13px] text-muted-foreground">
                  {t("Try a token symbol, pool pair, or action like borrow.")}
                </p>
              </div>
            )}
          </div>

          {/* The keys, as a desktop palette shows them; touch screens have no keyboard to hint at. */}
          <div
            aria-hidden
            className="flex items-center gap-4 border-t border-border px-4 py-2.5 text-[12px] text-muted-foreground max-md:hidden"
          >
            <span className="flex items-center gap-1.5">
              <kbd className={SEARCH_KEY_CLASS}>↑</kbd>
              <kbd className={SEARCH_KEY_CLASS}>↓</kbd>
              {t("Navigate")}
            </span>
            <span className="flex items-center gap-1.5">
              <kbd className={SEARCH_KEY_CLASS}>↵</kbd>
              {t("Select")}
            </span>
            <span className="ms-auto flex items-center gap-1.5">
              <kbd className={SEARCH_KEY_CLASS}>Esc</kbd>
              {t("Close")}
            </span>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
