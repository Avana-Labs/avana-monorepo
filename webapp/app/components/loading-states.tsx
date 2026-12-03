"use client"

import { useEffect, useState, type ReactNode } from "react"
import { usePathname } from "next/navigation"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"
import { DetailPageWidth, detailSectionStackClass } from "@/app/components/detail-page-primitives"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { MorphHandoff, MorphPart, morphKey, useArmedMorph } from "@/app/components/morph"
import { CHART_RANGE_OPTIONS, type ChartRangeOption } from "@/app/components/charts/types"
import {
  ASSET_SHORT_LABEL_CLASS,
  HERO_SUBTITLE_CLASS,
  HERO_TITLE_CLASS,
  HeroAvatarPair,
  HeroChartCard,
  HeroIdentityFrame,
  HeroLinks,
  HeroSection,
  HeroTokenAvatar,
  POOL_SHARE_ICON_CLASS,
} from "@/app/borrow/_detail/ui/DetailHeroLayout"
import {
  DetailAboutPlaceholder,
  HERO_FIGURE_CLASS,
  HeroChartPlaceholder,
  HeroContractLinePlaceholder,
  LoopStripPlaceholder,
} from "@/app/borrow/_detail/ui/DetailShellParts"
import {
  AssetSidebarShell,
  LendSidebarShell,
  LoopSidebarShell,
  PoolSidebarShell,
} from "@/app/borrow/_detail/sidebars/SidebarShell"

/**
 * The loading shells users see:
 * - the detail pages' route `loading.tsx` (Lend, Borrow pool, Borrow asset and Loop): the page's own layout and parts
 *   with grey bars where the values go, so the page replaces the shell in place;
 * - the Dashboard while the onboarding gate checks a wallet (`RouteContentSkeleton`), and its client's loading state.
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

// Mirrors `dashboard-page-client.tsx` so the real page reveals in place. Rendered BARE
// (no Page wrapper): the route already wraps content in `main.container >
// div.max-w-[1120px]`, and double-wrapping shifts the skeleton down.
function DashboardPageSkeleton() {
  return (
    <div className={detailSectionStackClass}>
      <div className="grid lg:grid-cols-[minmax(0,1fr)_360px] lg:grid-rows-[auto_1fr] lg:gap-x-12">
        {/* Greeting row + portfolio stat cards (full-width, matches PortfolioStatCards). */}
        <div className="min-w-0 pb-8 lg:col-span-2">
          <div className="mb-5 flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <Skeleton className="h-7 w-44 rounded-xs md:h-8" />
              <Skeleton className="size-8 shrink-0 rounded-full" />
            </div>
            <div className="hidden gap-2 lg:flex">
              {Array.from({ length: 6 }).map((_, index) => (
                <Skeleton key={`dashboard-action-${index}`} className="size-10 rounded-full" />
              ))}
            </div>
          </div>
          <ul className="flex w-full gap-3">
            {Array.from({ length: 3 }).map((_, index) => (
              <li
                key={`dashboard-stat-${index}`}
                className="w-[min(320px,88%)] shrink-0 snap-start sm:w-[calc((100%-0.75rem)/2)] lg:w-[calc((100%-1.5rem)/3)]"
              >
                {/* The stat cards size to their label and number (no sparkline without history). */}
                <Skeleton className="h-[92px] w-full rounded-radius-md" shimmer />
              </li>
            ))}
          </ul>
        </div>

        {/* Right sidebar: rewards cards + activity list. */}
        <aside className="min-w-0 lg:col-start-2 lg:row-start-2 lg:pt-8">
          <div className="space-y-3">
            {Array.from({ length: 2 }).map((_, index) => (
              <Surface key={`dashboard-reward-${index}`} className="p-4">
                <Skeleton className="h-3.5 w-24 rounded-xs" />
                <Skeleton className="mt-3 h-8 w-32 rounded-xs" />
              </Surface>
            ))}
          </div>
          <section className="mt-10 hidden border-t border-border pt-10 lg:block">
            <Skeleton className="mb-5 h-7 w-24 rounded-xs md:h-8" />
            <div className="space-y-3">
              {Array.from({ length: 5 }).map((_, index) => (
                <Skeleton key={`dashboard-activity-${index}`} className="h-12 w-full rounded-xs" />
              ))}
            </div>
          </section>
        </aside>

        {/* Left main: tab strip + positions table. */}
        <div className="min-w-0 lg:col-start-1 lg:row-start-2 lg:pt-8">
          <div className="mb-6 border-b border-border/90">
            <div className="flex gap-6 pb-3 sm:gap-9 sm:pb-4">
              {["w-16", "w-20", "w-16", "w-20"].map((width, index) => (
                <Skeleton key={`dashboard-tab-${index}`} className={cn("h-4 rounded-xs", width)} />
              ))}
            </div>
          </div>
          <Surface className="px-4 py-2">
            <div className="divide-y divide-border/70">
              {Array.from({ length: 5 }).map((_, index) => (
                <div key={`dashboard-row-${index}`} className="flex items-center justify-between gap-4 py-4">
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <Skeleton className="size-9 shrink-0 rounded-full" />
                    <div className="space-y-2">
                      <Skeleton className="h-4 w-24 rounded-xs" />
                      <Skeleton className="h-3 w-16 rounded-xs" />
                    </div>
                  </div>
                  <Skeleton className="hidden h-4 w-16 rounded-xs sm:block" />
                  <Skeleton className="h-8 w-20 rounded-radius-sm" />
                </div>
              ))}
            </div>
          </Surface>
        </div>
      </div>
    </div>
  )
}

/**
 * Dashboard loading state for `dashboard-page-client.tsx`. Surfaces a retry notice after
 * ~12s so a stuck snapshot does not spin silently forever. Rendered bare (no `Page`
 * wrapper): the dashboard route already supplies `main.container > div`.
 */
export function DashboardLoading({ onRetry, children }: { onRetry?: () => void; children?: ReactNode }) {
  const { t } = useTranslation()
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 12_000)
    return () => clearTimeout(timer)
  }, [])
  return (
    <div role="status" aria-busy="true" aria-live="polite" aria-label={t("Loading")}>
      <span className="sr-only">{t("Loading dashboard…")}</span>
      {slow ? (
        <div className="mb-6 flex flex-col items-center gap-2 rounded-radius-md border border-border/60 bg-card px-4 py-5 text-center">
          <p className="text-[13px] text-muted-foreground">{t("This is taking longer than usual.")}</p>
          {onRetry ? (
            <button
              type="button"
              onClick={onRetry}
              className="text-[13px] font-normal text-foreground underline underline-offset-4 hover:no-underline"
            >
              {t("Try again")}
            </button>
          ) : null}
        </div>
      ) : null}
      {children ?? <DashboardPageSkeleton />}
    </div>
  )
}

// market details — the shell is the page's own layout (DetailHeroLayout, the sidebars' frames and tabs) with grey bars
// where the values go, so the page replaces it in place.

type DetailProduct = "lend" | "pool" | "asset" | "loop"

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
  /** The Borrow pool page stacks its round links under the title on phones. */
  stacked: boolean
  /** The contract line lists facts after the network pill (Loop, Borrow pool) instead of leading with the venue. */
  facts: boolean
  heroBottom: string
  ranges: readonly ChartRangeOption[]
  /** Loop shows its rates and quick stats between the chart and About. */
  strip: boolean
  statistics?: { count: number; titleClassName: string }
  /** The Borrow asset page's sidebar sticks under the header. */
  stickySidebar: boolean
}

const KEY_STATISTICS_TITLE = "text-[22px] font-normal leading-none tracking-[-0.01em] text-foreground md:text-[24px]"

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
    stacked: false,
    facts: false,
    heroBottom: "mb-12",
    ranges: EVERY_RANGE,
    strip: false,
    // Price, Available Liquidity, Supply APY and Deposit capacity.
    statistics: { count: 4, titleClassName: KEY_STATISTICS_TITLE },
    stickySidebar: false,
  },
  pool: {
    testId: "borrow-pool-detail-skeleton",
    crumb: "Borrow",
    rootClassName: "bg-background",
    paired: true,
    titleRow: "tight",
    subtitle: false,
    stacked: true,
    facts: true,
    heroBottom: "mb-12",
    ranges: EVERY_RANGE,
    strip: false,
    statistics: {
      count: 6,
      titleClassName: "text-[22px] font-normal leading-none tracking-[-0.03em] text-foreground md:text-[24px]",
    },
    stickySidebar: false,
  },
  asset: {
    testId: "borrow-asset-detail-skeleton",
    crumb: "Borrow",
    rootClassName: "min-h-screen bg-background text-foreground",
    paired: false,
    titleRow: "tight",
    subtitle: true,
    stacked: false,
    facts: false,
    heroBottom: "mb-12",
    ranges: DAILY_RANGES,
    strip: false,
    // Available Liquidity, Borrow APR and Borrow capacity.
    statistics: { count: 3, titleClassName: KEY_STATISTICS_TITLE },
    stickySidebar: true,
  },
  loop: {
    testId: "loop-market-detail-skeleton",
    crumb: "Loop",
    rootClassName: "bg-background",
    paired: true,
    titleRow: "tight",
    subtitle: false,
    stacked: false,
    facts: true,
    heroBottom: "mb-8",
    ranges: DAILY_RANGES,
    strip: true,
    stickySidebar: false,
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

/** The shell is a picture of the page: nothing in it can be focused or clicked (the status region speaks for it). */
function makeInert(node: HTMLElement | null) {
  node?.setAttribute("inert", "")
}

function noopShell() {}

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
        <Skeleton className="size-12 rounded-full" />
        <Skeleton className="size-12 rounded-full" />
      </HeroAvatarPair>
    ) : (
      <Skeleton className="size-12 rounded-full" />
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

function DetailPageSkeleton({ product }: { product: DetailProduct }) {
  const { t } = useTranslation()
  const pathname = usePathname() ?? ""
  const { key, hero } = useHereArmedMorph()
  const spec = DETAIL_SHELLS[product]
  const shortLabelClassName = product === "asset" ? ASSET_SHORT_LABEL_CLASS : undefined
  const subtitle = !spec.subtitle ? null : hero ? (
    hero.subtitle ? (
      <span className={HERO_SUBTITLE_CLASS}>{hero.subtitle}</span>
    ) : null
  ) : (
    <span className={HERO_SUBTITLE_CLASS}>
      <LineBar className="h-[1em] w-14" />
    </span>
  )
  const sidebar = <DetailSidebarShell product={product} hero={hero} pathname={pathname} />

  // The same wrappers, grid and classes as the page's detail client, so every box lands where the page draws it.
  return (
    <div className={spec.rootClassName} role="status" aria-busy="true" aria-live="polite" aria-label={t("Loading")}>
      <span className="sr-only">{t("Loading…")}</span>
      <MorphHandoff>
        <main className="pb-24 pt-6 md:pb-12 md:pt-10" data-testid={spec.testId} aria-hidden ref={makeInert}>
          <div className="container mx-auto px-4">
            <DetailPageWidth>
              <nav className="mb-4 flex items-center gap-1.5 text-[15px] text-muted-foreground md:text-[16px]">
                <span className="transition-colors hover:text-foreground">{t(spec.crumb)}</span>
                <span aria-hidden className="font-normal text-muted-foreground">
                  ›
                </span>
                <span className="font-normal text-foreground">
                  {hero ? hero.title : <LineBar className="h-[1em] w-44" />}
                </span>
              </nav>

              <div className="grid lg:grid-cols-[minmax(0,1fr)_360px] lg:grid-rows-[auto_1fr] lg:gap-x-20">
                <div className="min-w-0 border-b border-border pb-5 lg:col-span-2">
                  <HeroIdentityFrame
                    className="pb-0"
                    stacked={spec.stacked}
                    titleRow={spec.titleRow}
                    icons={
                      <ShellHeroIcons
                        paired={spec.paired}
                        hero={hero}
                        morph={key}
                        shortLabelClassName={shortLabelClassName}
                      />
                    }
                    title={
                      hero ? (
                        <MorphPart morphKey={key} part="title">
                          <h1 className={HERO_TITLE_CLASS}>{hero.title}</h1>
                        </MorphPart>
                      ) : (
                        <h1 className={HERO_TITLE_CLASS}>
                          <LineBar className="h-6 w-48" />
                        </h1>
                      )
                    }
                    subtitle={subtitle}
                    contractLine={<HeroContractLinePlaceholder facts={spec.facts} />}
                    links={
                      <HeroLinks
                        xLabel="X"
                        onWebsite={noopShell}
                        onX={noopShell}
                        onShare={noopShell}
                        shareIconClassName={product === "pool" ? POOL_SHARE_ICON_CLASS : undefined}
                      />
                    }
                  />
                </div>

                <div className="min-w-0 lg:col-start-1 lg:row-start-2">
                  <HeroSection className={spec.heroBottom} testId="detail-hero-skeleton">
                    <HeroChartCard testId="detail-hero-chart-skeleton">
                      <HeroChartPlaceholder
                        ranges={spec.ranges}
                        figure={
                          hero?.figure ? (
                            <MorphPart morphKey={key} part="figure">
                              <span className={HERO_FIGURE_CLASS}>{hero.figure}</span>
                            </MorphPart>
                          ) : undefined
                        }
                      />
                    </HeroChartCard>
                  </HeroSection>
                  {spec.strip ? <LoopStripPlaceholder /> : null}
                  <DetailAboutPlaceholder statistics={spec.statistics} />
                </div>

                <div
                  className="hidden lg:col-start-2 lg:row-start-2 lg:block lg:self-start"
                  data-testid="detail-sidebar-skeleton"
                >
                  <div>{spec.stickySidebar ? <div className="sticky top-20">{sidebar}</div> : sidebar}</div>
                </div>
              </div>
            </DetailPageWidth>
          </div>
        </main>
      </MorphHandoff>
    </div>
  )
}

/**
 * The content skeleton under the persistent site header: the detail pages' shells by path, and the Dashboard's while
 * the onboarding gate checks a wallet (the only route the gate holds back). Any other path draws nothing.
 */
export function RouteContentSkeleton() {
  const pathname = usePathname() ?? ""
  if (pathname.startsWith("/borrow/markets/")) return <DetailPageSkeleton product="pool" />
  if (pathname.startsWith("/borrow/assets/")) return <DetailPageSkeleton product="asset" />
  if (pathname.startsWith("/lend/markets/")) return <DetailPageSkeleton product="lend" />
  if (pathname.startsWith("/loop/markets/")) return <DetailPageSkeleton product="loop" />
  if (pathname === "/dashboard" || pathname.startsWith("/dashboard/")) {
    // Must match the dashboard route's own wrapper so the route skeleton, the client's
    // skeleton and the real content all paint at the identical position.
    return (
      <Page mainClassName="px-3 py-6 sm:px-4 md:py-10">
        <DashboardPageSkeleton />
      </Page>
    )
  }
  return null
}
