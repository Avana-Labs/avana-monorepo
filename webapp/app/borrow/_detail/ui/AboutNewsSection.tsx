"use client"

import type * as React from "react"
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import { PhoneFigureColumnCell, PhoneFigureColumnHeader } from "@/app/components/market-table-primitives"
import { cn } from "@/lib/utils"
import { FitText } from "@/app/lib/ui/fit-text"
import type { AboutCard as AboutCardData } from "@/app/lib/borrow-detail"
import { ArrowUpRight } from "@/app/components/icons"
import { ActionMetricHelp } from "@/app/components/action-page/action-metric-help"
import { AboutCard } from "@/app/borrow/_detail/pool-sections"
import type { AboutTokenLinks } from "@/app/borrow/_detail/pool-sections/AboutCard"
import type { AboutTemplate } from "@/app/lib/detail-page/about-description"
import { NewsCard } from "./NewsCard"
import { buildNewsItems } from "@/app/borrow/_detail/lib/news"
import { normalizeGovernanceParameters } from "@/app/borrow/_detail/lib/governance-parameters"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { intlLocaleFor } from "@/app/lib/i18n/language-html-lang"
import { localizeFigureLabel, redenominateCompactUsd } from "@/app/lib/currency/format"
import { useExactCompact } from "@/app/lib/currency/use-exact-compact"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import { detailSectionStackClass } from "@/app/components/detail-page-primitives"
import { TablePager, useTablePagination } from "@/app/components/table-pager"
import {
  formatChangelogDate,
  formatPlainAmount,
  isCapParameter,
  isUnlimitedCap,
  ownChanges, rescaleCollateralRiskChanges, uniqueChanges,
  reserveStatusKeys,
} from "@/app/lib/detail-page/governance-display"
import { PHONE_INDEX_BODY, PHONE_INDEX_COL, PHONE_INDEX_HEADER, TABLE_HEADER_ROW } from "@/app/lib/ui/table-row-hover"
import { DETAIL_PIN_BODY, DETAIL_PIN_HEADER, DETAIL_SLIDE_BOX } from "@/app/lib/ui/detail-table"
import { SECTION_TITLE_CLASS } from "@/app/lib/ui/type-scale"
import { plainFigure } from "@/app/lib/currency/locale-digits"

const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect

/**
 * A paged table's box keeps the tallest page's height it has shown at its current width, so moving to a shorter page
 * (fewer rows, or one-line figures) never pulls the page up under the pager. A new width measures afresh.
 */
function useSteadyHeight(page: number) {
  const box = useRef<HTMLDivElement | null>(null)
  const [minHeight, setMinHeight] = useState<number | null>(null)
  const width = useRef(0)
  const grow = useCallback(() => {
    const element = box.current
    if (!element) return
    const height = element.scrollHeight
    setMinHeight((current) => (current == null || height > current ? height : current))
  }, [])
  useIsomorphicLayoutEffect(() => {
    grow()
  }, [grow, page])
  useEffect(() => {
    const element = box.current
    if (!element || typeof ResizeObserver === "undefined") return
    width.current = element.clientWidth
    const observer = new ResizeObserver(() => {
      if (element.clientWidth === width.current) return
      width.current = element.clientWidth
      setMinHeight(null)
      requestAnimationFrame(grow)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [grow])
  return { ref: box, minHeight }
}

function shortExecutor(executor: string): string {
  return executor.replace(/\s+(executor|multisig)$/i, "")
}

type Props = {
  about: AboutCardData
  newsImageUrl?: string
  newsImageLabel?: string
  aboutTitle?: string
  aboutLinks?: AboutTokenLinks
  compactAboutTitle?: boolean
  aboutTemplate?: AboutTemplate
  newsTitle?: string
  /** Optional outbound link for "View all" / items. Never default to Aave governance. */
  governanceUrl?: string
  mediaVariant?: "card" | "icon"
  afterAbout?: React.ReactNode
  /** Rendered right after the parameters, before the changelog (the Oracle Configuration). */
  afterParameters?: React.ReactNode
  beforeGovernance?: React.ReactNode
  hideParameters?: boolean
  capUnit?: string
  /** The Risk Module's premium (percent): Governance Activity's "Collateral risk" changes read on its scale. */
  collateralRiskPct?: number | null
  className?: string
}

/** A parameter's one short word, for a tile too narrow for its whole name. */
const SHORT_PARAMETER_LABELS: Record<string, string> = {
  "Liquidation threshold": "LT",
  "Liquidation at": "Liquidation",
  "Liquidation bonus": "Bonus",
  "Target health factor": "Health",
  "Borrow capacity": "Borrow cap",
  "Deposit capacity": "Deposit cap",
  "Pledge capacity": "Pledge",
  "Max leverage": "Leverage",
}

/** A parameter's name on one line: whole where the row has room for it beside its help icon, else its short word. */
function ParameterLabel({ text, short, help }: { text: string; short: string; help: React.ReactNode }) {
  const row = useRef<HTMLDivElement>(null)
  const ruler = useRef<HTMLSpanElement>(null)
  const helpBox = useRef<HTMLSpanElement>(null)
  const [fits, setFits] = useState(true)
  useIsomorphicLayoutEffect(() => {
    const element = row.current
    if (!element || !ruler.current) return
    const measure = () => {
      const room = element.getBoundingClientRect().width - (helpBox.current?.getBoundingClientRect().width ?? 0) - 4
      if (room > 0 && ruler.current) setFits(ruler.current.getBoundingClientRect().width <= room)
    }
    measure()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [text])
  return (
    <div ref={row} className="relative flex min-w-0 items-center gap-1 text-[14px] font-normal leading-snug text-muted-foreground">
      <span className="min-w-0 truncate">{fits ? text : short}</span>
      {help ? (
        <span ref={helpBox} className="inline-flex shrink-0">
          {help}
        </span>
      ) : null}
      <span
        ref={ruler}
        aria-hidden
        data-text={text}
        className="invisible absolute start-0 top-0 whitespace-nowrap before:content-[attr(data-text)]"
      />
    </div>
  )
}

const SUFFIX_MULTIPLIER = { K: 1e3, M: 1e6, B: 1e9 } as const

export function compactUsdAmount(value: string): number | null {
  const match = /^(-?)\$([\d,]+(?:\.\d+)?)([KMB])$/.exec(plainFigure(value.trim()))
  if (!match) return null
  const usd = Number(match[2]!.replace(/,/g, "")) * SUFFIX_MULTIPLIER[match[3] as keyof typeof SUFFIX_MULTIPLIER]
  if (!Number.isFinite(usd)) return null
  return match[1] ? -usd : usd
}

export function AboutNewsSection({
  about,
  newsImageUrl,
  newsImageLabel,
  aboutTitle = "About",
  aboutLinks,
  compactAboutTitle = false,
  aboutTemplate,
  newsTitle = "Protocol Parameters",
  governanceUrl,
  afterAbout,
  afterParameters,
  beforeGovernance,
  hideParameters = false,
  capUnit,
  collateralRiskPct,
  className,
}: Props) {
  const { t, language } = useTranslation()
  const locale = intlLocaleFor(language)
  const { ctx } = useCurrency()
  const sandbox = useNetworkMode() === "sandbox"
  const exactCompact = useExactCompact()
  const shownValue = (value: string, parameter?: string) => {
    // A suffixed amount reads at one precision, whichever way the change recorded it ("$21M" beside "$25.0M"): the page's own two decimals, as Key Statistics ("$21.00M").
    const compactUsd = compactUsdAmount(value)
    if (compactUsd !== null) return exactCompact(compactUsd)
    const money = redenominateCompactUsd(value, ctx)
    if (money !== value) return money
    const status = reserveStatusKeys(value)
    if (status) return status.map((key) => t(key)).join(", ")
    if (isUnlimitedCap(parameter, value)) return t("Unlimited")
    if (/^Unlimited \S+$/.test(value)) return value.replace("Unlimited", t("Unlimited"))
    const amount = formatPlainAmount(value, parameter && isCapParameter(parameter) ? capUnit : undefined)
    return amount !== value ? amount : localizeFigureLabel(t(value).replace(/^Unlimited(?= )/, t("Unlimited")))
  }
  const newsItems = buildNewsItems(about, newsImageUrl, newsImageLabel)
  // An asset page (Borrow or Earn) lists the asset's own changes, never a collateral's Max LTV or liquidation terms.
  const assetPage = aboutTemplate?.kind === "asset" || aboutTemplate?.kind === "lend" || aboutTemplate?.kind === "lendOffChain"
  const governanceParameters = normalizeGovernanceParameters(about, aboutTemplate?.kind === "asset" ? "asset" : "collateral", [], {
    collateralFactorApart: sandbox,
  })
  const changes = rescaleCollateralRiskChanges(uniqueChanges(assetPage ? ownChanges(governanceParameters?.changelog ?? []) : (governanceParameters?.changelog ?? [])), sandbox ? collateralRiskPct : null)
  const changelog = useTablePagination(changes, 5)
  const steadyTable = useSteadyHeight(changelog.page)
  const [phoneFigure, setPhoneFigure] = useState<"current" | "previous" | "date">("current")
  const phoneFigures = [
    { id: "current" as const, label: t("Current") },
    { id: "previous" as const, label: t("Previous") },
    { id: "date" as const, label: t("Date") },
  ]

  return (
    <div className={cn(detailSectionStackClass, "pt-10", className)}>
      <AboutCard about={about} title={aboutTitle} compact={compactAboutTitle} links={aboutLinks} template={aboutTemplate} plain />
      {afterAbout}
      {governanceParameters ? (
        <>
          {hideParameters ? null : (
            <section aria-label={t(newsTitle)} className="space-y-5">
              <div className="flex items-center justify-between gap-3">
                <h2 className={cn("min-w-0 break-words", SECTION_TITLE_CLASS)}>
                  {t(newsTitle)}
                </h2>
                {governanceUrl ? (
                  <a
                    href={governanceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="shrink-0 text-[13px] font-medium text-brand transition-colors hover:text-brand/80"
                  >
                    {t("View all")}
                  </a>
                ) : null}
              </div>

              <div className="grid grid-cols-2 gap-x-6 gap-y-6 lg:grid-cols-4 lg:gap-x-8">
                {governanceParameters.parameters.filter((parameter) => parameter.value && parameter.value !== "—").map((parameter) => {
                  const parameterContent = (
                    <>
                      <div className="flex min-w-0 items-start justify-between gap-4">
                        <div className="min-w-0 flex-1">
                          {/* Four tiles across from 1024: a name too long for its tile takes its short word ("LT", "Health"). */}
                          <ParameterLabel
                            text={t(parameter.label)}
                            short={t(SHORT_PARAMETER_LABELS[parameter.label] ?? parameter.label)}
                            help={
                              parameter.description ? (
                                <ActionMetricHelp text={parameter.description} topic={parameter.label} />
                              ) : null
                            }
                          />
                        </div>
                        {parameter.status ? (
                          <span className="shrink-0 rounded-full bg-surface-inset px-2.5 py-1 text-[12px] font-medium leading-none text-muted-foreground">
                            {t(parameter.status)}
                          </span>
                        ) : null}
                      </div>
                      {/* At the tile's foot, so a label on two lines keeps the row's values on one line. */}
                      <div className="mt-auto pt-2 font-data text-[22px] font-normal leading-none tracking-[-0.01em] text-foreground">
                        {shownValue(parameter.value)}
                      </div>
                    </>
                  )

                  return parameter.href ? (
                    <a
                      key={parameter.id}
                      href={parameter.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="group flex min-w-0 flex-col transition-colors"
                    >
                      {parameterContent}
                    </a>
                  ) : (
                    <article key={parameter.id} className="flex min-w-0 flex-col">
                      {parameterContent}
                    </article>
                  )
                })}
              </div>
            </section>
          )}

          {afterParameters}

          {beforeGovernance}

          <section aria-label={t("Governance activity")} className="space-y-5">
            <h2 className={SECTION_TITLE_CLASS}>
              {t("Governance activity")}
            </h2>
            {/* Its four columns at every width: below 1024 a narrower box slides the table under its locked Parameter
                column. It keeps the tallest page's height, so a shorter page (the last) never moves the page under it. */}
            <div
              ref={steadyTable.ref}
              style={steadyTable.minHeight ? { minHeight: steadyTable.minHeight } : undefined}
              className={cn("relative overflow-x-auto", DETAIL_SLIDE_BOX)}
            >
              <table className="w-full min-w-[520px] table-auto border-separate border-spacing-0 text-[13px] lg:min-w-[560px]">
                {/* The parameter takes what is left: Previous and Current are as wide as their widest figure over every
                    page (the hidden sizing row below), so "10,000,000 USDC" is never cut and no page moves the columns,
                    and the date keeps "Apr 1, 2026" and its link on one line. */}
                <colgroup>
                  <col className={PHONE_INDEX_COL} />
                  <col />
                  <col className="hidden" />
                  <col />
                  <col />
                  <col className="w-[120px]" />
                </colgroup>
                <thead>
                  <tr className={TABLE_HEADER_ROW}>
                    <th className={cn(PHONE_INDEX_HEADER, "sm:min-w-12")}>#</th>
                    <th className={cn("w-full max-w-0 px-4", DETAIL_PIN_HEADER)}>{t("Parameter")}</th>
                    <PhoneFigureColumnHeader options={phoneFigures} value={phoneFigure} onChange={setPhoneFigure} />
                    <th className="whitespace-nowrap px-4">{t("Previous")}</th>
                    <th className="whitespace-nowrap px-4">{t("Current")}</th>
                    <th className="px-3 pr-4">{t("Date")}</th>
                  </tr>
                </thead>
                {/* The Activity History's rows: no line between them, 10px above and below. */}
                <tbody>
                  {changelog.pageItems.map((entry, index) => {
                    const date = (
                      <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                        {t(formatChangelogDate(entry.date, locale))}
                        {entry.href && !sandbox ? (
                          <a
                            href={entry.href}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={t("View transaction")}
                            className="text-muted-foreground transition-colors hover:text-foreground"
                          >
                            <ArrowUpRight className="h-3.5 w-3.5" />
                          </a>
                        ) : null}
                      </span>
                    )
                    const parameterLabel = entry.band ? `${t(entry.parameter)} · ${entry.band}` : t(entry.parameter)
                    const source = t(entry.source)
                    const sourceLine = `${source} · ${t(shortExecutor(entry.executor))}`
                    return (
                    <tr key={entry.id} className="group transition-colors hover:bg-hover">
                      <td className={cn(PHONE_INDEX_BODY, "py-2.5 align-top text-[13px]")}>{changelog.pageStart + index + 1}</td>
                      <th
                        scope="row"
                        className={cn(
                          "max-w-0 px-4 py-2.5 text-left align-top rtl:text-right",
                          DETAIL_PIN_BODY,
                          // Its own fill hides the row's tint where it slides: the tint is laid over it.
                          "max-lg:group-hover:[background-image:linear-gradient(hsl(var(--hover-overlay)),hsl(var(--hover-overlay)))]",
                        )}
                      >
                        {/* Two lines at most, each cut on its own in its column (a row stacked 3 lines at 1440 and 5
                            rows at 375), so the sub-line keeps the column gap before Previous. */}
                        <span className="block truncate text-[13px] font-medium text-foreground" title={parameterLabel}>
                          {parameterLabel}
                        </span>
                        {/* Where both do not fit, the change's source alone, whole. */}
                        <span className="mt-0.5 block text-[12px] font-normal leading-snug text-muted-foreground" title={sourceLine}>
                          <FitText text={sourceLine} short={source} className="truncate" />
                        </span>
                      </th>
                      <PhoneFigureColumnCell className="py-2.5 align-top">
                        <span
                          className={cn(
                            "block truncate font-data text-[13px] font-medium leading-snug tabular-nums",
                            phoneFigure === "current" ? "text-foreground" : "text-muted-foreground",
                          )}
                        >
                          {phoneFigure === "date"
                            ? date
                            : shownValue(phoneFigure === "previous" ? entry.previous : entry.current, entry.parameter)}
                        </span>
                      </PhoneFigureColumnCell>
                      {/* A figure too wide for its column breaks before its unit onto the row's second line, never a third. */}
                      <td
                        className="px-4 py-2.5 align-top font-data text-[13px] font-medium leading-snug tabular-nums text-muted-foreground"
                        title={shownValue(entry.previous, entry.parameter)}
                      >
                        <span className="line-clamp-2 break-words">{shownValue(entry.previous, entry.parameter)}</span>
                      </td>
                      <td
                        className="px-4 py-2.5 align-top font-data text-[13px] font-medium leading-snug tabular-nums text-foreground"
                        title={shownValue(entry.current, entry.parameter)}
                      >
                        <span className="line-clamp-2 break-words">{shownValue(entry.current, entry.parameter)}</span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 pr-4 align-top text-[13px] text-muted-foreground">
                        {date}
                      </td>
                    </tr>
                    )
                  })}
                </tbody>
                {/* No height, never read: every page's figures, so Previous and Current fit the widest of them all. */}
                <tfoot aria-hidden="true">
                  <tr>
                    <td className="p-0" />
                    <td className="p-0" />
                    <td className="hidden p-0" />
                    {(["previous", "current"] as const).map((side) => (
                      <td key={side} className="px-4 py-0 font-data text-[13px] font-medium tabular-nums">
                        {changes.map((entry) => (
                          <span key={entry.id} className="invisible block h-0 overflow-hidden">
                            {shownValue(entry[side], entry.parameter)}
                          </span>
                        ))}
                      </td>
                    ))}
                    <td className="p-0" />
                  </tr>
                </tfoot>
              </table>
            </div>
            <TablePager
              page={changelog.page}
              pageCount={changelog.pageCount}
              onPageChange={changelog.setPage}
              label={t("Changelog pagination")}
              showTotal
            />
          </section>
        </>
      ) : newsItems.length > 0 ? (
        <NewsCard
          items={newsItems}
          title={newsTitle}
          viewAllHref={governanceUrl}
          itemHrefFallback={governanceUrl}
          plain
        />
      ) : null}
    </div>
  )
}
