"use client"

import type { ReactNode } from "react"
import { usePathname } from "next/navigation"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { MorphHandoff, MorphPart, morphKey, useArmedMorph } from "@/app/components/morph"
import { HeroContractLine } from "@/app/components/hero-contract-line"
import { CHART_RANGE_OPTIONS, type ChartRangeOption } from "@/app/components/charts/types"
import { formatChartValue } from "@/app/components/charts/format"
import {
  ASSET_SHORT_LABEL_CLASS,
  HERO_SUBTITLE_CLASS,
  HERO_AVATAR_CLASS,
  HERO_AVATAR_SIZE_CLASS,
  HERO_TITLE_CLASS,
  HeroAvatarPair,
  HeroChartCard,
  HeroIdentityFrame,
  HeroLinks,
  HeroSection,
  HeroTokenAvatar,
  HeroTitlePhoneTag,
  HeroTwoPartTitle,
} from "@/app/borrow/_detail/ui/DetailHeroLayout"
import { DetailMobileActions, DetailPageFrame, type DetailProduct } from "@/app/borrow/_detail/ui/DetailPageFrame"
import {
  DetailAboutPlaceholder,
  type DetailStatisticsShell,
  HERO_FIGURE_CLASS,
  HeroChartPlaceholder,
  HeroContractLinePlaceholder,
} from "@/app/borrow/_detail/ui/DetailShellParts"
import {
  AssetSidebarShell,
  LendSidebarShell,
  LoopSidebarShell,
  PoolSidebarShell,
} from "@/app/borrow/_detail/sidebars/SidebarShell"
import { poolLearnLinks, tokenLearnLinks, type LearnLink } from "@/app/lib/detail-page/learn-links"
import { isTestnetMode } from "@/app/lib/detail-page/dex-links"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import { SECTION_TITLE_CLASS } from "@/app/lib/ui/type-scale"

/**
 * The loading shells users see:
 * - the detail pages' route `loading.tsx` (Lend, Borrow pool, Borrow asset and Loop): the page's own frame
 *   (DetailPageFrame) and parts with grey bars where the values go, so the page replaces the shell in place;
 * - the Portfolio while the onboarding gate checks a wallet (`RouteContentSkeleton`), and its sections' loading state.
 * List pages, Swap and Rewards have no loading shell: a navigation keeps the page it leaves until the next one is ready.
 */

type BlockProps = {
  children: ReactNode
  className?: string
}

/**
 * Shared page shell. Width + padding must match the real route or the page shifts on
 * reveal; `mainClassName` lets a route override the padding to match its own main.
 */
function Page({ children, className, mainClassName }: BlockProps & { mainClassName?: string }) {
  const { t } = useTranslation()
  return (
    // A single polite status region announces the load once; the placeholder blocks inside
    // are decorative (aria-hidden) so assistive tech isn't dragged across empty rectangles.
    <div className="bg-background" role="status" aria-busy="true" aria-live="polite" aria-label={t("Loading")}>
      <span className="sr-only">{t("Loading…")}</span>
      <main className={cn("container mx-auto", mainClassName ?? "px-4 py-8")}>
        <div className={cn("mx-auto max-w-[1120px]", className)}>{children}</div>
      </main>
    </div>
  )
}

/** Mirrors the borderless product cards (`bg-card`, no border/shadow). */
function Surface({ children, className }: BlockProps) {
  return <section className={cn("rounded-radius-md border-0 bg-card shadow-none", className)}>{children}</section>
}

// Mirrors the Portfolio (`app/portfolio-2/portfolio-2-client.tsx`) so the page reveals in place: the main column (the
// 226px hero: its greeting, balance and position summary beside the 184px chart with its line tabs and ranges (UX13); then For you and the tab strip, each 48px after the section before) and, from lg, the 340px rail beside the chart
// with its flat sections: Hot markets (72px rows, 36px icons) and Activity (60px rows, 32px icons). Below lg it is one column with the rail under the
// tabs, as the page is. Rendered BARE (no Page wrapper): the route already wraps content in `main.container > div`.
function PortfolioPageSkeleton() {
  return (
    <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_340px] lg:grid-rows-[auto_1fr] lg:gap-x-12">
      <div className="min-w-0 space-y-12 lg:col-start-1 lg:row-start-1">
        {/* Hero (PortfolioHero, UX13): the greeting level with Hot markets, the balance and the position summary in a 13rem
            column, ending level with the row on the 184px chart's foot: its line tabs on the left, the ranges on the
            right, 226px in all from md; stacked on a phone, the row under the chart. */}
        <section className="md:h-[226px]">
          <div className="grid gap-6 md:grid-cols-[minmax(0,13rem)_minmax(0,1fr)] md:gap-10">
            <div className="flex flex-col md:justify-between md:pt-1.5">
              <Skeleton className="mb-1.5 h-5 w-40 rounded-xs" />
              <Skeleton className="h-5 w-32 rounded-xs" />
              <Skeleton className="mt-2 h-4 w-36 rounded-xs" />
              <div className="mt-5 space-y-2.5 border-t border-border pt-4">
                <Skeleton className="h-5 w-full rounded-xs" />
                <Skeleton className="h-5 w-full rounded-xs" />
                <Skeleton className="h-5 w-full rounded-xs" />
              </div>
            </div>
            <div>
              <Skeleton className="h-[184px] w-full rounded-radius-md" shimmer />
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                <Skeleton className="h-[30px] w-40 rounded-xs" />
                <Skeleton className="h-[30px] w-48 rounded-xs" />
              </div>
            </div>
          </div>
        </section>

        {/*
          For you (P33): on phones the small title with its two arrows, then one card filling the width; from md no
          title and three cards across. Each card: the icon and its button, two text lines, the figure.
        */}
        <section>
          <div className="mb-5 flex items-center justify-between gap-3 md:hidden">
            <Skeleton className="h-5 w-20 rounded-xs" />
            <div className="flex items-center gap-2">
              <Skeleton className="size-10 rounded-full" />
              <Skeleton className="size-10 rounded-full" />
            </div>
          </div>
          <div className="flex gap-3 overflow-hidden md:grid md:grid-cols-3">
            {Array.from({ length: 3 }).map((_, index) => (
              <div
                key={`portfolio-for-you-${index}`}
                className="flex h-[174px] w-full shrink-0 flex-col rounded-radius-card bg-card p-4 md:w-auto md:min-w-0"
              >
                <div className="flex items-center justify-between gap-3">
                  <Skeleton className="size-8 rounded-full" />
                  <Skeleton className="h-7 w-[88px] rounded-radius-control" />
                </div>
                <Skeleton className="mt-3 h-5 w-4/5 rounded-xs" />
                <Skeleton className="mt-1 h-[18px] w-3/5 rounded-xs" />
                <div className="mt-auto">
                  <Skeleton className="h-5 w-16 rounded-xs" />
                  <Skeleton className="mt-1 h-4 w-20 rounded-xs" />
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Tab strip, then the tab's four figures and its rows. */}
        <section>
          <div className="border-b border-border/90">
            <div className="flex gap-6 pb-3 sm:gap-7 sm:pb-4">
              {["w-16", "w-14", "w-16", "w-12"].map((width, index) => (
                <Skeleton key={`portfolio-tab-${index}`} className={cn("h-4 rounded-xs", width)} />
              ))}
            </div>
          </div>
          <div className="mt-[18px] space-y-8">
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 sm:gap-0">
              {Array.from({ length: 4 }).map((_, index) => (
                <div key={`portfolio-stat-${index}`} className="space-y-2">
                  <Skeleton className="h-3.5 w-20 rounded-xs" />
                  <Skeleton className="h-6 w-24 rounded-xs" />
                </div>
              ))}
            </div>
            <Surface className="px-4 py-2">
              <div className="divide-y divide-border/70">
                {Array.from({ length: 3 }).map((_, index) => (
                  <div key={`portfolio-row-${index}`} className="flex items-center justify-between gap-4 py-4">
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <Skeleton className="size-8 shrink-0 rounded-full" />
                      <div className="space-y-2">
                        <Skeleton className="h-4 w-16 rounded-xs" />
                        <Skeleton className="h-3 w-32 rounded-xs" />
                      </div>
                    </div>
                    <Skeleton className="h-4 w-16 rounded-xs" />
                  </div>
                ))}
              </div>
            </Surface>
          </div>
        </section>
      </div>

      {/* The rail (PortfolioRail), beside the chart from lg: Hot markets, then Activity, each a title over rows split
          by hairlines, with no card (V27). */}
      <aside className="min-w-0 space-y-5 lg:col-start-2 lg:row-span-2 lg:row-start-1">
        {/* Hot markets: on phones the title with its two arrows and one row at a time, as the card draws them; from md
            the title alone over its four rows. */}
        <div>
          <div className="flex h-10 items-center justify-between gap-2 px-3 max-md:mb-5">
            <Skeleton className="h-5 w-28 rounded-xs" />
            <div className="flex items-center gap-2 md:hidden">
              <Skeleton className="size-10 rounded-full" />
              <Skeleton className="size-10 rounded-full" />
            </div>
          </div>
          <div className="flex gap-3 overflow-hidden md:block md:divide-y md:divide-border">
            {Array.from({ length: 4 }).map((_, index) => (
              <div key={`portfolio-market-${index}`} className="flex h-[72px] w-full shrink-0 items-center gap-3 px-3">
                <Skeleton className="size-9 shrink-0 rounded-full" />
                <Skeleton className="h-4 flex-1 rounded-xs" />
                <Skeleton className="h-7 w-16 shrink-0 rounded-xs" />
              </div>
            ))}
          </div>
        </div>
        <div>
          <div className="flex h-10 items-center px-3">
            <Skeleton className="h-5 w-24 rounded-xs" />
          </div>
          <div className="divide-y divide-border">
            {Array.from({ length: 6 }).map((_, index) => (
              <div key={`portfolio-activity-${index}`} className="flex h-[60px] items-center gap-3 px-3">
                <Skeleton className="size-8 shrink-0 rounded-full" />
                <Skeleton className="h-4 flex-1 rounded-xs" />
              </div>
            ))}
          </div>
        </div>
      </aside>
    </div>
  )
}

// market details — the shell is the page's own frame (DetailPageFrame) and layout (DetailHeroLayout, the sidebars'
// frames and tabs) with grey bars where the values go, so the page replaces it in place.

type DetailShellSpec = {
  testId: string
  /** The breadcrumb's first link, the product's list page. */
  crumb: string
  /** The page's outer wrapper: the Borrow asset page also fills the screen's height. */
  rootClassName: string
  paired: boolean
  /** Lend leaves a wider gap between the title and the symbol. */
  titleRow: "tight" | "wide"
  /** The single-asset pages show the symbol after the title. */
  subtitle: boolean
  heroBottom: string
  ranges: readonly ChartRangeOption[]
  /** Loop's title is two parts ("USDC / GHO · Borrow GHO"): on phones the second takes a line of its own. */
  twoPartTitle: boolean
  statistics?: DetailStatisticsShell
  /** The Borrow asset page's sidebar sticks under the header. */
  stickySidebar: boolean
}

/** Key Statistics' title: the section-title token (DS1), as the pages draw it. */
const KEY_STATISTICS_TITLE = SECTION_TITLE_CLASS

/** The ranges each hero offers: Lend and Borrow pool keep 1D; Borrow asset and Loop drop it for daily data. */
const EVERY_RANGE = CHART_RANGE_OPTIONS
const DAILY_RANGES = CHART_RANGE_OPTIONS.filter((range) => range !== "1D")

/** Each page's layout, from its detail client (webapp/app/{lend,borrow,loop}/…/*-detail-client.tsx). */
const DETAIL_SHELLS: Record<DetailProduct, DetailShellSpec> = {
  lend: {
    testId: "lend-market-detail-skeleton",
    crumb: "Earn",
    rootClassName: "bg-background",
    paired: false,
    titleRow: "wide",
    subtitle: true,
    heroBottom: "mb-12",
    ranges: EVERY_RANGE,
    twoPartTitle: false,
    // Price, Available Liquidity, Supply APY (its green premium line under it) and Deposit capacity.
    statistics: { count: 4, titleClassName: KEY_STATISTICS_TITLE, premiumAt: 2 },
    stickySidebar: true,
  },
  pool: {
    testId: "borrow-pool-detail-skeleton",
    crumb: "Borrow",
    rootClassName: "bg-background",
    paired: true,
    titleRow: "tight",
    subtitle: false,
    heroBottom: "mb-12",
    ranges: EVERY_RANGE,
    twoPartTitle: false,
    // Four top figures and the card's Market group (L10).
    statistics: { count: 4, titleClassName: SECTION_TITLE_CLASS, cardGroups: [2] },
    stickySidebar: true,
  },
  asset: {
    testId: "borrow-asset-detail-skeleton",
    crumb: "Borrow",
    rootClassName: "min-h-screen bg-background text-foreground",
    paired: false,
    titleRow: "tight",
    subtitle: true,
    heroBottom: "mb-12",
    ranges: DAILY_RANGES,
    twoPartTitle: false,
    // Available Liquidity, Borrow APY (its green premium line under it) and Borrow capacity.
    statistics: { count: 3, titleClassName: KEY_STATISTICS_TITLE, premiumAt: 1 },
    stickySidebar: true,
  },
  loop: {
    testId: "loop-market-detail-skeleton",
    crumb: "Loop",
    rootClassName: "bg-background",
    paired: true,
    titleRow: "tight",
    subtitle: false,
    heroBottom: "mb-12",
    ranges: DAILY_RANGES,
    twoPartTitle: true,
    // About right under the chart, then Key Statistics (L10): four top figures, then the card's Fees and Collateral
    // pool groups (the debt has its own section under it since 22 Dec).
    statistics: { count: 4, titleClassName: KEY_STATISTICS_TITLE, cardGroups: [3, 3] },
    stickySidebar: true,
  },
}

type ArmedMorph = NonNullable<ReturnType<typeof useArmedMorph>>

/** The pressed row's morph when it opened this page (or the page's own, from an earlier visit); null otherwise. */
function useHereArmedMorph() {
  const pathname = usePathname()
  const armed = useArmedMorph()
  const key = morphKey(pathname ?? "")
  return { key, hero: armed && armed.key === key && armed.icons.length > 0 ? armed : null }
}

/** A grey bar in a line of text, centred on it so the line keeps its height. */
function LineBar({ className }: { className?: string }) {
  return <Skeleton className={cn("inline-block rounded-xs align-middle", className)} />
}

/**
 * The shell is a picture of the page: nothing in it can be focused or clicked, and assistive tech skips it (the status
 * region around it speaks for it).
 */
function makeInert(node: HTMLElement | null) {
  node?.setAttribute("inert", "")
  node?.setAttribute("aria-hidden", "true")
}

function ShellHeroIcons({
  paired,
  hero,
  morph,
  shortLabelClassName,
}: {
  paired: boolean
  hero: ArmedMorph | null
  morph: string
  shortLabelClassName?: string
}) {
  if (!hero) {
    return paired ? (
      <HeroAvatarPair>
        <Skeleton className={cn(HERO_AVATAR_SIZE_CLASS, "rounded-full")} />
        <Skeleton className={cn(HERO_AVATAR_SIZE_CLASS, "rounded-full")} />
      </HeroAvatarPair>
    ) : (
      // In the page's own icon box (an inline box on the cell's text line), so the cell is the page's height (T3).
      <span className={HERO_AVATAR_CLASS}>
        <Skeleton className={cn(HERO_AVATAR_SIZE_CLASS, "rounded-full")} />
      </span>
    )
  }
  const avatars = hero.icons.slice(0, paired ? 2 : 1).map((icon, index) => (
    <MorphPart key={`${icon.label}-${index}`} morphKey={morph} part={index === 0 ? "icon" : "icon-2"}>
      <HeroTokenAvatar
        label={icon.label}
        iconUrl={icon.url}
        shortLabel={icon.label}
        textClass={icon.textClass}
        shortLabelClassName={shortLabelClassName}
      />
    </MorphPart>
  ))
  return paired ? <HeroAvatarPair>{avatars}</HeroAvatarPair> : <>{avatars}</>
}

/**
 * The page's three links before its data: a token page's are always CoinGecko, X and News; a Loop's are Uniswap, X
 * and DeFiLlama; a Borrow pool's follow its venue when a row or visit named it. Only then are the slots left empty.
 * The shell is inert, so the links can't be followed yet.
 */
function shellLearnLinks(product: DetailProduct, hero: ArmedMorph | null, testnet: boolean): LearnLink[] | null {
  if (product === "lend" || product === "asset") {
    return tokenLearnLinks({ symbol: hero?.icons[0]?.label ?? hero?.subtitle ?? "", name: hero?.title })
  }
  const venue = product === "loop" ? "Uniswap v4" : hero?.identity?.venueLabel
  if (!venue) return null
  return poolLearnLinks({
    venue,
    chainLabel: hero?.identity?.chainLabel ?? "",
    realNetwork: false,
    // As the page: a testnet's pools are on no DEX list, so the shell draws no pool slot either (B8).
    testnet,
    symbols: hero?.icons.map((icon) => icon.label) ?? [],
  })
}

/** The Loop debt token from the market's slug ("eth-usdt--usdt" borrows USDT). */
function loopDebtSymbol(pathname: string): string | undefined {
  const slug = decodeURIComponent(pathname.split("/").filter(Boolean).at(-1) ?? "")
  const debt = slug.includes("--") ? slug.split("--").at(-1) : undefined
  return debt ? debt.toUpperCase() : undefined
}

function DetailSidebarShell({
  product,
  hero,
  pathname,
}: {
  product: DetailProduct
  hero: ArmedMorph | null
  pathname: string
}) {
  const symbols = hero?.icons.map((icon) => icon.label) ?? []
  if (product === "lend") return <LendSidebarShell symbol={symbols[0]} />
  if (product === "asset") return <AssetSidebarShell symbol={symbols[0]} />
  if (product === "pool") return <PoolSidebarShell pair={symbols} />
  return <LoopSidebarShell pair={symbols} debt={hero ? loopDebtSymbol(pathname) : undefined} />
}

/** A detail page's loading shell: the page's frame and parts, with grey bars where the values go. */
export function DetailPageSkeleton({ product }: { product: DetailProduct }) {
  const { t } = useTranslation()
  const pathname = usePathname() ?? ""
  const { key, hero } = useHereArmedMorph()
  const networkMode = useNetworkMode()
  const spec = DETAIL_SHELLS[product]
  const shortLabelClassName = product === "asset" ? ASSET_SHORT_LABEL_CLASS : undefined
  // The page's round links as empty slots of their size, in the identity row on desktop as the page draws them.
  const testnet = isTestnetMode(networkMode)
  // Before the venue is known: a testnet pool page draws two links (X, DeFiLlama; no DEX page), every other page three.
  const links = <HeroLinks links={shellLearnLinks(product, hero, testnet)} slots={product === "pool" && testnet ? 2 : 3} />
  const subtitle = !spec.subtitle ? null : hero ? (
    hero.subtitle ? (
      <span className={HERO_SUBTITLE_CLASS}>{hero.subtitle}</span>
    ) : null
  ) : (
    <span className={HERO_SUBTITLE_CLASS}>
      <LineBar className="h-[1em] w-14" />
    </span>
  )

  return (
    <div role="status" aria-busy="true" aria-live="polite" aria-label={t("Loading")}>
      <span className="sr-only">{t("Loading…")}</span>
      <MorphHandoff>
        <DetailPageFrame
          rootClassName={spec.rootClassName}
          rootRef={makeInert}
          mainTestId={spec.testId}
          sidebarTestId="detail-sidebar-skeleton"
          crumbLabel={t(spec.crumb)}
          name={hero ? hero.title : <LineBar className="h-[1em] w-44" />}
          crumbLinks={links}
          identity={
            <HeroIdentityFrame
              className="pb-0"
              titleRow={spec.titleRow}
              icons={
                <ShellHeroIcons
                  paired={spec.paired}
                  hero={hero}
                  morph={key}
                  shortLabelClassName={shortLabelClassName}
                />
              }
              titleMorphKey={hero ? key : undefined}
              title={
                hero ? (
                  <h1 className={HERO_TITLE_CLASS}>
                    {spec.twoPartTitle ? <HeroTwoPartTitle title={hero.title} /> : hero.title}
                  </h1>
                ) : (
                  // Not an h1: a first visit's HTML holds this shell beside the page that replaces it, and an empty
                  // title bar is no heading. Same box, so nothing moves when the page's h1 takes its place: the h1's
                  // 8px bottom margin (globals.css gives every heading mb-2) is added here too.
                  <div className={cn(HERO_TITLE_CLASS, "mb-2")} data-shell-title>
                    <LineBar className="h-6 w-48" />
                  </div>
                )
              }
              subtitle={subtitle}
              contractLine={
                // The page's own chips when an earlier visit handed them over (T4); otherwise the chips' boxes.
                hero?.identity ? (
                  <HeroContractLine
                    chainLabel={hero.identity.chainLabel}
                    venueLabel={hero.identity.venueLabel}
                    meta={hero.identity.meta}
                    contract={hero.identity.contract}
                    addressPending
                    lead={spec.twoPartTitle ? <HeroTitlePhoneTag title={hero.title} /> : undefined}
                  />
                ) : (
                  <HeroContractLinePlaceholder product={product} />
                )
              }
              links={links}
            />
          }
          sidebar={<DetailSidebarShell product={product} hero={hero} pathname={pathname} />}
          stickySidebar={spec.stickySidebar}
          mobileBar={<DetailMobileActions product={product} />}
        >
          <HeroSection className={spec.heroBottom} testId="detail-hero-skeleton">
            <HeroChartCard testId="detail-hero-chart-skeleton">
              <HeroChartPlaceholder
                ranges={spec.ranges}
                metricTabs={
                  product === "asset"
                    ? ["Borrowed", "Draw cap", "Utilization"]
                    : product === "loop"
                      ? ["Deposited", "Borrowed", "Draw cap", "Utilization"]
                      : product === "pool"
                        ? ["Pledged", "Borrowed", "Utilization"]
                        : undefined
                }
                figure={
                  hero && (hero.figureUsd !== undefined || hero.figure) ? (
                    <MorphPart morphKey={key} part="figure">
                      {/* The page's own format when the row gave the number (T4), else the row's text. */}
                      <span className={HERO_FIGURE_CLASS}>
                        {hero.figureUsd !== undefined ? formatChartValue("usdCompact", hero.figureUsd) : hero.figure}
                      </span>
                    </MorphPart>
                  ) : undefined
                }
              />
            </HeroChartCard>
          </HeroSection>
          <DetailAboutPlaceholder
            statistics={spec.statistics}
            wideLines={product === "pool" || product === "loop" ? 6 : 5}
            title={
              hero
                ? t("About {name}").replace("{name}", spec.twoPartTitle ? hero.title.split(" · ")[0]! : hero.title)
                : undefined
            }
          />
        </DetailPageFrame>
      </MorphHandoff>
    </div>
  )
}

/**
 * The content skeleton under the persistent site header: the detail pages' shells by path, and the Portfolio's while
 * the onboarding gate checks a wallet (the only route the gate holds back, also at its old address /dashboard, which
 * next.config.mjs rewrites to /portfolio). Any other path draws nothing.
 */
export function RouteContentSkeleton() {
  const pathname = usePathname() ?? ""
  if (pathname.startsWith("/borrow/collateral/")) return <DetailPageSkeleton product="pool" />
  if (pathname.startsWith("/borrow/assets/")) return <DetailPageSkeleton product="asset" />
  if (pathname.startsWith("/earn/assets/")) return <DetailPageSkeleton product="lend" />
  if (pathname.startsWith("/loop/markets/")) return <DetailPageSkeleton product="loop" />
  if (["/portfolio", "/dashboard"].some((route) => pathname === route || pathname.startsWith(`${route}/`))) {
    // Must match the Portfolio route's own wrapper (app/portfolio/page.tsx) so the route skeleton and the real
    // content paint at the identical position.
    return (
      <Page mainClassName="px-3 py-6 sm:px-4 md:py-10">
        <PortfolioPageSkeleton />
      </Page>
    )
  }
  return null
}
