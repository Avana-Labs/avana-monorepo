"use client"

import { Suspense, type ReactNode } from "react"
import { usePathname } from "next/navigation"
import { ActionLinkReading, useAddressedAction } from "@/app/components/action-page/action-link-reading"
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
import { useOnActionPage } from "@/app/lib/action-system/use-on-action-page"

type BlockProps = {
  children: ReactNode
  className?: string
}

/** Shared page shell. Width + padding must match the real route or the page shifts on reveal; `mainClassName` lets a route override the padding to match its own main. */
function Page({ children, className, mainClassName }: BlockProps & { mainClassName?: string }) {
  const { t } = useTranslation()
  return (
    <div className="bg-background" role="status" aria-busy="true" aria-live="polite" aria-label={t("Loading")}>
      <span className="sr-only">{t("Loading…")}</span>
      <main className={cn("container mx-auto", mainClassName ?? "px-4 py-8")}>
        <div className={cn("mx-auto max-w-[1120px]", className)}>{children}</div>
      </main>
    </div>
  )
}

function Surface({ children, className }: BlockProps) {
  return <section className={cn("rounded-radius-md border-0 bg-card shadow-none", className)}>{children}</section>
}

function PortfolioPageSkeleton() {
  return (
    <>
    {/* The greeting with the wallet's mark (PortfolioGreeting). */}
    <div className="mb-6 flex items-center gap-3 md:mb-14">
      <Skeleton className="size-7 shrink-0 rounded-xs md:size-8" />
      <Skeleton className="h-7 w-40 rounded-xs" />
    </div>
    {/* The page's grid (portfolio-2-client): from lg the tabs on the top row, the chart beside the actions and the
        Overview, a line, then the tab beside the rail; below lg the chart, the Overview, the tabs over their rows. */}
    <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_268px] lg:gap-x-6 lg:gap-y-0 xl:grid-cols-[minmax(0,1fr)_340px] xl:gap-x-12">
      {/* Hero (PortfolioHero): the balance over the detail pages' 310px chart, its tabs and ranges under it. */}
      <section className="min-w-0 lg:col-start-1 lg:row-start-2">
        <Skeleton className="h-9 w-56 rounded-xs" />
        <Skeleton className="mt-2.5 h-4 w-32 rounded-xs" />
        <Skeleton className="mt-4 h-[226px] w-full rounded-radius-card" shimmer />
        <div className="mt-4 flex items-center justify-between">
          <Skeleton className="h-7 w-40 rounded-full" />
          <Skeleton className="h-7 w-40 rounded-full" />
        </div>
      </section>
      {/* The actions (from lg) and the Overview's five rows. */}
      <div className="min-w-0 lg:col-start-2 lg:row-start-2">
        <div className="mb-6 hidden grid-cols-2 gap-2 lg:grid">
          {Array.from({ length: 4 }).map((_, index) => (
            <Skeleton key={`portfolio-action-${index}`} className="h-[70px] rounded-2xl" />
          ))}
        </div>
        <Skeleton className="mb-2.5 h-5 w-20 rounded-xs" />
        <div className="space-y-1.5">
          {Array.from({ length: 5 }).map((_, index) => (
            <Skeleton key={`portfolio-overview-${index}`} className="h-5 w-full rounded-xs" />
          ))}
        </div>
      </div>
      <div aria-hidden className="hidden h-px bg-border lg:col-span-2 lg:row-start-3 lg:mb-8 lg:mt-10 lg:block" />

      {/* Tab strip, then the tab's rows. */}
      <section className="min-w-0 lg:contents">
        <div className="border-b border-border/90 lg:col-span-2 lg:row-start-1 lg:mb-7">
          <div className="flex gap-6 pb-3 max-sm:justify-between sm:gap-7 sm:pb-4">
            {["w-16", "w-12", "w-16", "w-16", "w-16"].map((width, index) => (
              <Skeleton key={`portfolio-tab-${index}`} className={cn("h-4 rounded-xs", width)} />
            ))}
          </div>
        </div>
        <div className="mt-[18px] lg:col-start-1 lg:row-start-4 lg:mt-0">
          <Skeleton className="h-6 w-44 rounded-xs" />
          <Skeleton className="mt-2 h-3.5 w-16 rounded-xs" />
          <Surface className="mt-4 px-4 py-2">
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

      {/* The rail (PortfolioRail), beside the tab from lg: For you, then Recent activities, each a title over rows split
          by hairlines, with no card; from lg each title has a line under it, the rows sit flat and a hairline parts the two. */}
      <aside className="min-w-0 space-y-5 lg:col-start-2 lg:row-start-4 lg:-mt-2.5 lg:space-y-4">
        {/* For you: on phones the title with its two arrows and one row at a time, as the card draws them; from md
            the title alone over its four rows. */}
        <div>
          <div className="flex h-10 items-center justify-between gap-2 px-3 max-md:mb-5 lg:mb-2 lg:h-auto lg:pt-1.5">
            <div className="space-y-2">
              <Skeleton className="h-5 w-28 rounded-xs" />
              <Skeleton className="hidden h-3.5 w-36 rounded-xs lg:block" />
            </div>
            <div className="flex items-center gap-2 md:hidden">
              <Skeleton className="size-10 rounded-full" />
              <Skeleton className="size-10 rounded-full" />
            </div>
          </div>
          <div className="flex gap-3 overflow-hidden md:block md:max-lg:divide-y md:divide-border">
            {Array.from({ length: 4 }).map((_, index) => (
              <div key={`portfolio-market-${index}`} className="flex h-[62px] w-full shrink-0 items-center gap-3 px-3 lg:h-[52px]">
                <Skeleton className="size-8 shrink-0 rounded-full" />
                <Skeleton className="h-4 flex-1 rounded-xs" />
                <Skeleton className="h-7 w-16 shrink-0 rounded-xs" />
              </div>
            ))}
          </div>
        </div>
        <div aria-hidden className="mx-3 hidden h-px bg-border lg:block" />
        <div>
          <div className="flex h-10 items-center px-3 lg:mb-2 lg:h-auto">
            <div className="space-y-2">
              <Skeleton className="h-5 w-24 rounded-xs" />
              <Skeleton className="hidden h-3.5 w-24 rounded-xs lg:block" />
            </div>
          </div>
          <div className="divide-y divide-border lg:divide-y-0 lg:[&>div:nth-child(n+6)]:hidden">
            {Array.from({ length: 6 }).map((_, index) => (
              <div key={`portfolio-activity-${index}`} className="flex h-[60px] items-center gap-3 px-3 lg:h-[52px]">
                <Skeleton className="size-8 shrink-0 rounded-full" />
                <Skeleton className="h-4 flex-1 rounded-xs" />
              </div>
            ))}
          </div>
        </div>
      </aside>
    </div>
    </>
  )
}

type DetailShellSpec = {
  testId: string
  crumb: string
  rootClassName: string
  paired: boolean
  titleRow: "tight" | "wide"
  subtitle: boolean
  heroBottom: string
  ranges: readonly ChartRangeOption[]
  twoPartTitle: boolean
  statistics?: DetailStatisticsShell
  stickySidebar: boolean
}

const KEY_STATISTICS_TITLE = SECTION_TITLE_CLASS

const EVERY_RANGE = CHART_RANGE_OPTIONS
const DAILY_RANGES = CHART_RANGE_OPTIONS.filter((range) => range !== "1D")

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
    statistics: { count: 3, titleClassName: KEY_STATISTICS_TITLE, premiumAt: 1 },
    stickySidebar: true,
  },
  loop: {
    testId: "loop-market-detail-skeleton",
    crumb: "Leverage",
    rootClassName: "bg-background",
    paired: true,
    titleRow: "tight",
    subtitle: false,
    heroBottom: "mb-12",
    ranges: DAILY_RANGES,
    twoPartTitle: true,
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

function LineBar({ className }: { className?: string }) {
  return <Skeleton className={cn("inline-block rounded-xs align-middle", className)} />
}

/** The shell is a picture of the page: nothing in it can be focused or clicked, and assistive tech skips it (the status region around it speaks for it). */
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
    testnet,
    symbols: hero?.icons.map((icon) => icon.label) ?? [],
  })
}

function DetailSidebarShell({
  product,
  hero,
}: {
  product: DetailProduct
  hero: ArmedMorph | null
}) {
  const symbols = hero?.icons.map((icon) => icon.label) ?? []
  if (product === "lend") return <LendSidebarShell symbol={symbols[0]} />
  if (product === "asset") return <AssetSidebarShell symbol={symbols[0]} />
  if (product === "pool") return <PoolSidebarShell pair={symbols} />
  return <LoopSidebarShell pair={symbols} />
}

export function DetailPageSkeleton({ product }: { product: DetailProduct }) {
  const page = <MarketPageSkeleton product={product} />
  // An action's address is its market page's path with `?action=`: on the way to it, the action's own frame, never the
  // page's. The address is read inside its own boundary (a prerender draws the page's frame there).
  return (
    <Suspense fallback={page}>
      <ActionOrPageFrame page={page} />
    </Suspense>
  )
}

function ActionOrPageFrame({ page }: { page: ReactNode }) {
  const action = useAddressedAction()
  return action ? <ActionLinkReading {...action} /> : page
}

function MarketPageSkeleton({ product }: { product: DetailProduct }) {
  const { t } = useTranslation()
  const { key, hero } = useHereArmedMorph()
  const networkMode = useNetworkMode()
  const spec = DETAIL_SHELLS[product]
  const shortLabelClassName = product === "asset" ? ASSET_SHORT_LABEL_CLASS : undefined
  // The page's round links as empty slots of their size, in the identity row on desktop as the page draws them.
  const testnet = isTestnetMode(networkMode)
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
                  <div className={cn(HERO_TITLE_CLASS, "mb-2")} data-shell-title>
                    <LineBar className="h-6 w-48" />
                  </div>
                )
              }
              subtitle={subtitle}
              contractLine={
                // The page's own chips when an earlier visit handed them over; otherwise the chips' boxes.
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
          sidebar={<DetailSidebarShell product={product} hero={hero} />}
          stickySidebar={spec.stickySidebar}
          mobileBar={<DetailMobileActions product={product} />}
        >
          <HeroSection className={spec.heroBottom} testId="detail-hero-skeleton">
            <HeroChartCard testId="detail-hero-chart-skeleton">
              <HeroChartPlaceholder
                ranges={spec.ranges}
                metricTabs={
                  product === "asset"
                    ? ["Utilization", "Borrowed", "Draw cap"]
                    : product === "loop"
                      ? ["Utilization", "Deposited", "Borrowed", "Draw cap"]
                      : product === "pool"
                        ? ["Utilization", "Pledged", "Borrowed"]
                        : undefined
                }
                figure={
                  hero && (hero.figureUsd !== undefined || hero.figure) ? (
                    <MorphPart morphKey={key} part="figure">
                      {/* The page's own format when the row gave the number, else the row's text. */}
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

export function RouteContentSkeleton() {
  const pathname = usePathname() ?? ""
  // An action at its market page's address (`?action=deposit`) is no market page.
  const actionPage = useOnActionPage()
  if (actionPage) return null
  if (/^\/borrow\/[^/]+\/collateral\/[^/]+\/[^/]+/.test(pathname)) return <DetailPageSkeleton product="pool" />
  if (/^\/borrow\/[^/]+\/borrowable\/[^/]+\/[^/]+/.test(pathname)) return <DetailPageSkeleton product="asset" />
  if (/^\/earn\/[^/]+\/[^/]+/.test(pathname)) return <DetailPageSkeleton product="lend" />
  if (/^\/leverage\/[^/]+\/[^/]+\/[^/]+/.test(pathname)) return <DetailPageSkeleton product="loop" />
  if (pathname === "/portfolio" || pathname.startsWith("/portfolio/")) {
    // Must match the Portfolio route's own wrapper (app/portfolio/page.tsx) so the route skeleton and the real content paint at the identical position.
    return (
      <Page mainClassName="px-3 py-6 sm:px-4 md:py-10">
        <PortfolioPageSkeleton />
      </Page>
    )
  }
  return null
}
