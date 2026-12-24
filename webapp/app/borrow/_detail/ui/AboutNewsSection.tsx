"use client"

import type * as React from "react"
import { useState } from "react"
import { PhoneFigureColumnCell, PhoneFigureColumnHeader } from "@/app/components/market-table-primitives"
import { cn } from "@/lib/utils"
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
import { LANGUAGE_HTML_LANG } from "@/app/lib/i18n/language-html-lang"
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
import { SECTION_TITLE_CLASS } from "@/app/lib/ui/type-scale"
import { plainFigure } from "@/app/lib/currency/locale-digits"

/** Trim role suffixes ("executor"/"multisig") so the changelog second line fits on one line. */
function shortExecutor(executor: string): string {
  return executor.replace(/\s+(executor|multisig)$/i, "")
}

type Props = {
  about: AboutCardData
  newsImageUrl?: string
  newsImageLabel?: string
  aboutTitle?: string
  /** The token's website and X from its metadata, shown as chips under the About text when present. */
  aboutLinks?: AboutTokenLinks
  compactAboutTitle?: boolean
  /** The market type's About template (lib/detail-page/about-description.ts). */
  aboutTemplate?: AboutTemplate
  newsTitle?: string
  /** Optional outbound link for "View all" / items. Never default to Aave governance. */
  governanceUrl?: string
  /** Legacy prop; media placement is now fixed to the news-style thumbnail. */
  mediaVariant?: "card" | "icon"
  afterAbout?: React.ReactNode
  /** Rendered right after the parameters, before the changelog (the Oracle Configuration). */
  afterParameters?: React.ReactNode
  /** Rendered after `afterParameters` and before Governance Activity (the Interest Rate Model). */
  beforeGovernance?: React.ReactNode
  /** Leaves out the Protocol Parameters grid (Lend pages show the figures a supplier needs in Key Statistics). */
  hideParameters?: boolean
  /** The token a cap is counted in ("DAI"): a changelog cap of "1000000" reads "1,000,000 DAI". */
  capUnit?: string
  /** The Risk Module's premium (percent): Governance Activity's "Collateral risk" changes read on its scale. */
  collateralRiskPct?: number | null
  className?: string
}

const SUFFIX_MULTIPLIER = { K: 1e3, M: 1e6, B: 1e9 } as const

/** A suffixed compact USD label ("$21M", "-$1.5K") as dollars; null for any other value. */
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
  const locale = LANGUAGE_HTML_LANG[language] ?? "en"
  const { ctx } = useCurrency()
  // A Sandbox change's transaction is simulated: no explorer has it, so its date carries no link.
  const sandbox = useNetworkMode() === "sandbox"
  const exactCompact = useExactCompact()
  // Money parameters arrive as compact USD ("$350.00K"): show them in the display currency; a reserve status reads as
  // words ("Borrowable"); a plain cap amount is grouped ("1,000,000 DAI"); other values translate.
  const shownValue = (value: string, parameter?: string) => {
    // A suffixed amount reads at one precision, whichever way the change recorded it ("$21M" beside "$25.0M"): the
    // page's own two decimals, as Key Statistics ("$21.00M").
    const compactUsd = compactUsdAmount(value)
    if (compactUsd !== null) return exactCompact(compactUsd)
    const money = redenominateCompactUsd(value, ctx)
    if (money !== value) return money
    const status = reserveStatusKeys(value)
    if (status) return status.map((key) => t(key)).join(", ")
    if (isUnlimitedCap(parameter, value)) return t("Unlimited")
    // "Unlimited USDS", as the risk parameters record a cap at its maximum: the word translates, the token stays.
    if (/^Unlimited \S+$/.test(value)) return value.replace("Unlimited", t("Unlimited"))
    const amount = formatPlainAmount(value, parameter && isCapParameter(parameter) ? capUnit : undefined)
    return amount !== value ? amount : localizeFigureLabel(t(value).replace(/^Unlimited(?= )/, t("Unlimited")))
  }
  const newsItems = buildNewsItems(about, newsImageUrl, newsImageLabel)
  // An asset page (Borrow or Earn) lists the asset's own changes, never a collateral's Max LTV or liquidation terms.
  const assetPage = aboutTemplate?.kind === "asset" || aboutTemplate?.kind === "lend" || aboutTemplate?.kind === "lendOffChain"
  // A Borrow asset page lists the asset's own parameters (borrow cap, reserve factor), not a collateral's.
  const governanceParameters = normalizeGovernanceParameters(about, aboutTemplate?.kind === "asset" ? "asset" : "collateral")
  const changelog = useTablePagination(
    // Only the Sandbox's captured figures are rescaled: a test network's changes are the chain's own (23 Dec).
    rescaleCollateralRiskChanges(uniqueChanges(assetPage ? ownChanges(governanceParameters?.changelog ?? []) : (governanceParameters?.changelog ?? [])), sandbox ? collateralRiskPct : null),
    5,
  )
  // C49: a phone shows #, the parameter and one figure its header's menu picks (the list tables' phone look).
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
                    className="shrink-0 text-[13px] font-medium text-sky-500 transition-colors hover:text-sky-400"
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
                        <div className="min-w-0">
                          <div className="flex items-center gap-1 text-[14px] font-normal leading-snug text-muted-foreground">
                            {t(parameter.label)}
                            {parameter.description ? (
                              <ActionMetricHelp text={parameter.description} topic={parameter.label} />
                            ) : null}
                          </div>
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
            {/* Phones fit the table to the screen: #, the parameter and one figure its header's menu picks (Current,
                Previous or Date; C49). From `sm` up it keeps its four columns. */}
            <div className="relative overflow-x-auto">
              <table className="w-full table-fixed border-separate border-spacing-0 text-[13px] sm:min-w-[560px]">
                <colgroup>
                  <col className={PHONE_INDEX_COL} />
                  <col className="sm:w-[34%]" />
                  <col className="w-[42%] sm:hidden" />
                  <col className="hidden sm:table-column sm:w-[16%]" />
                  <col className="hidden sm:table-column sm:w-[20%]" />
                  {/* D7: room for "Apr 1, 2026" and its link on one line. */}
                  <col className="hidden sm:table-column sm:w-[22%]" />
                </colgroup>
                <thead>
                  <tr className={TABLE_HEADER_ROW}>
                    <th className={PHONE_INDEX_HEADER}>#</th>
                    <th className="px-4 max-sm:px-2">{t("Parameter")}</th>
                    <PhoneFigureColumnHeader options={phoneFigures} value={phoneFigure} onChange={setPhoneFigure} />
                    <th className="hidden px-4 sm:table-cell">{t("Previous")}</th>
                    <th className="hidden px-4 sm:table-cell">{t("Current")}</th>
                    <th className="hidden px-3 pr-4 sm:table-cell">{t("Date")}</th>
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
                    // A band status row names its pool's fee tier when the pair has several pools ("Custom range · 0.01%").
                    const parameterLabel = entry.band ? `${t(entry.parameter)} · ${entry.band}` : t(entry.parameter)
                    return (
                    <tr key={entry.id} className="transition-colors hover:bg-hover">
                      <td className={cn(PHONE_INDEX_BODY, "py-2.5 align-top text-[13px]")}>{changelog.pageStart + index + 1}</td>
                      <th scope="row" className="px-4 py-2.5 text-left align-top max-sm:px-2">
                        {/* Two lines at most, each cut on its own (a row stacked 3 lines at 1440 and 5 rows at 375).
                            From `sm` the second runs on under Previous and Current, whose own second line is empty. */}
                        <span className="block truncate text-[13px] font-medium text-foreground" title={parameterLabel}>
                          {parameterLabel}
                        </span>
                        <span className="mt-0.5 block truncate text-[12px] font-normal leading-snug sm:w-[200%] rtl:sm:w-full text-muted-foreground">
                          {t(entry.source)} · {t(shortExecutor(entry.executor))}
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
                      <td
                        className="hidden truncate px-4 py-2.5 align-top font-data text-[13px] font-medium tabular-nums text-muted-foreground sm:table-cell"
                        title={shownValue(entry.previous, entry.parameter)}
                      >
                        {shownValue(entry.previous, entry.parameter)}
                      </td>
                      <td
                        className="hidden truncate px-4 py-2.5 align-top font-data text-[13px] font-medium leading-snug tabular-nums text-foreground sm:table-cell"
                        title={shownValue(entry.current, entry.parameter)}
                      >
                        {shownValue(entry.current, entry.parameter)}
                      </td>
                      <td className="hidden whitespace-nowrap px-3 py-2.5 pr-4 align-top text-[13px] text-muted-foreground sm:table-cell">
                        {date}
                      </td>
                    </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <TablePager
              page={changelog.page}
              pageCount={changelog.pageCount}
              onPageChange={changelog.setPage}
              label={t("Changelog pagination")}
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
