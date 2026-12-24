"use client"

import type { ReactNode } from "react"
import { ActionMetricHelp } from "@/app/components/action-page/action-metric-help"
import { ArrowUpRight } from "@/app/components/icons"
import { resolveBorrowDetailMetricHelp } from "@/app/lib/borrow-detail/metric-help"
import { serverCompactUsd } from "@/app/lib/currency/format"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { STAT_VALUE_CLASS, statValueSizeClass } from "@/app/lib/ui/stat-value-size"
import {
  HERO_LABEL_CLASS,
  LIST_TEXT_CLASS,
  LIST_TEXT_NUMERIC_CLASS,
  SECTION_TITLE_CLASS,
  STAT_LABEL_CLASS,
} from "@/app/lib/ui/type-scale"
import { cn } from "@/lib/utils"

export type KeyStat = {
  id: string
  label: string
  value: string
  tooltip?: string
  /** The value is a copy key shown through t() (e.g. "No cap"). */
  translateValue?: boolean
  /** A rate's green "+X%" under it: what the collateral risk premium adds, as QuickStatsGrid shows it. */
  riskPremiumLabel?: string
  /** The value opens this page in a new tab (a contract on its explorer). */
  href?: string
}

export type KeyStatGroup = {
  id: string
  label: ReactNode
  rows: readonly KeyStat[]
  /** Figures that may fill this group's column when it is shorter than the others, in order. */
  spare?: readonly KeyStat[]
}

/**
 * The card's columns, as even as the figures allow (Josue, 22 Dec: "3, 3, 3 or 4, 4, 4", never a column with a gap
 * under it): a group shorter than the longest takes figures from its own spares until it is as long.
 */
export function evenKeyStatGroups(groups: readonly KeyStatGroup[]): KeyStatGroup[] {
  const shown = groups.filter((group) => group.rows.length > 0)
  if (shown.length < 2) return shown
  const longest = Math.max(...shown.map((group) => group.rows.length))
  return shown.map((group) => {
    const missing = longest - group.rows.length
    if (missing <= 0 || !group.spare?.length) return group
    const taken = new Set(group.rows.map((row) => row.id))
    const fill = group.spare.filter((row) => !taken.has(row.id)).slice(0, missing)
    return { ...group, rows: [...group.rows, ...fill] }
  })
}

/** At most this many figures in the top row; the rest go in the card under it. */
export const KEY_STAT_HERO_COUNT = 4

/** The card's columns from md up, by its number of groups: they sit side by side, and stack on phones. */
export const KEY_STATS_GROUP_COLUMNS: Record<number, string> = { 1: "", 2: "md:grid-cols-2", 3: "md:grid-cols-3" }

/** The top row's grid, the card and one of its rows: shared with the loading shell (DetailAboutPlaceholder). */
export const KEY_STATS_HERO_GRID_CLASS = "grid grid-cols-2 gap-x-6 gap-y-6 lg:grid-cols-4 lg:gap-x-8"
export const KEY_STATS_CARD_CLASS = "grid gap-x-8 gap-y-5 rounded-radius-card border border-border px-4 py-3"
export const KEY_STATS_ROW_CLASS = "flex min-h-8 items-center justify-between gap-3 border-b py-1 border-border/60 last:border-b-0"

/** A detail page's Key Statistics section title (the one name on every detail page). */
export const KEY_STATISTICS_TITLE = "Key statistics"

/** The four figures of the top row, as the Protocol Parameters row draws its figures. */
export function KeyStatsHeroRow({ stats }: { stats: readonly KeyStat[] }) {
  const { t } = useTranslation()
  const { ctx } = useCurrency()
  if (stats.length === 0) return null
  return (
    // Three or six figures sit in three columns (two even rows of six), never four with a gap at the end.
    <div
      className={cn(KEY_STATS_HERO_GRID_CLASS, stats.length % 3 === 0 && stats.length <= 6 && "lg:grid-cols-3")}
      data-testid="key-stats-hero"
    >
      {stats.map((stat) => {
        const tooltip = stat.tooltip ?? resolveBorrowDetailMetricHelp(stat.label)
        const value = stat.translateValue ? t(stat.value) : serverCompactUsd(stat.value, ctx)
        return (
          <article key={stat.id} className="min-w-0">
            <div className={cn("flex items-center gap-1", HERO_LABEL_CLASS)}>
              {t(stat.label)}
              {tooltip ? <ActionMetricHelp text={tooltip} topic={stat.label} /> : null}
            </div>
            <div className={cn("mt-2 text-foreground", STAT_VALUE_CLASS, statValueSizeClass(value))}>{value}</div>
            {stat.riskPremiumLabel ? (
              <div className="mt-1 font-data text-[13px] tabular-nums text-success rtl:text-right" data-testid="risk-premium-label">
                {stat.riskPremiumLabel}
              </div>
            ) : null}
          </article>
        )
      })}
    </div>
  )
}

/**
 * The rest of the figures in one bordered card: small muted group labels over compact label → value rows (32px, thin
 * dividers). The groups sit side by side from md up so the card stays a rectangle, and stack on phones.
 */
export function KeyStatsCard({ groups }: { groups: readonly KeyStatGroup[] }) {
  const { t } = useTranslation()
  const { ctx } = useCurrency()
  const shown = evenKeyStatGroups(groups)
  if (shown.length === 0) return null
  return (
    <div
      className={cn(KEY_STATS_CARD_CLASS, KEY_STATS_GROUP_COLUMNS[Math.min(shown.length, 3)])}
      data-testid="key-stats-card"
    >
      {shown.map((group) => (
        <section key={group.id} className="min-w-0" data-testid={`key-stats-group-${group.id}`}>
          <h3 className={cn("mb-1", STAT_LABEL_CLASS)}>{group.label}</h3>
          <dl>
            {group.rows.map((stat) => {
              const tooltip = stat.tooltip ?? resolveBorrowDetailMetricHelp(stat.label)
              return (
                <div
                  key={stat.id}
                  className={KEY_STATS_ROW_CLASS}
                  data-testid={`key-stat-${stat.id}`}
                >
                  <dt
                    className={cn(
                      "flex min-w-0 items-center gap-1",
                      LIST_TEXT_CLASS,
                      "text-muted-foreground dark:text-muted-foreground",
                    )}
                  >
                    {t(stat.label)}
                    {tooltip ? <ActionMetricHelp text={tooltip} topic={stat.label} /> : null}
                  </dt>
                  <dd className={cn("shrink-0 text-right", LIST_TEXT_NUMERIC_CLASS)}>
                    {stat.href ? (
                      <a
                        href={stat.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`${t("View on explorer")} ${stat.value}`}
                        className="tap-area relative inline-flex items-center gap-1 [--tap-min:28px] hover:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {stat.value}
                        <ArrowUpRight className="size-3.5 text-muted-foreground" aria-hidden />
                      </a>
                    ) : stat.translateValue ? (
                      t(stat.value)
                    ) : (
                      serverCompactUsd(stat.value, ctx)
                    )}
                  </dd>
                </div>
              )
            })}
          </dl>
        </section>
      ))}
    </div>
  )
}

/** Key Statistics: the title, the top row of four figures and, when there are more, the card with the rest. */
export function KeyStatisticsPanel({
  hero,
  groups = [],
  testId,
}: {
  hero: readonly KeyStat[]
  groups?: readonly KeyStatGroup[]
  testId?: string
}) {
  const { t } = useTranslation()
  return (
    <section aria-label={t(KEY_STATISTICS_TITLE)} className="space-y-6" data-testid={testId}>
      <h2 className={SECTION_TITLE_CLASS}>{t(KEY_STATISTICS_TITLE)}</h2>
      <KeyStatsHeroRow stats={hero} />
      <KeyStatsCard groups={groups} />
    </section>
  )
}

/**
 * Splits a page's figures into the top row and the rest: the preferred ids first, in their order, topped up to four
 * from the others; everything left goes to the card. Four figures or fewer all stay in the top row.
 */
export function splitKeyStats<T extends { id: string }>(
  stats: readonly T[],
  preferredIds: readonly string[],
): { hero: T[]; rest: T[] } {
  if (stats.length <= KEY_STAT_HERO_COUNT) return { hero: [...stats], rest: [] }
  const preferred = preferredIds.flatMap((id) => stats.filter((stat) => stat.id === id))
  const others = stats.filter((stat) => !preferred.includes(stat))
  const hero = [...preferred, ...others].slice(0, KEY_STAT_HERO_COUNT)
  return { hero, rest: stats.filter((stat) => !hero.includes(stat)) }
}
