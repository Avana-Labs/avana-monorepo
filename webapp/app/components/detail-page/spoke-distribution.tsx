"use client"

import Link from "next/link"
import { useMemo } from "react"
import { api } from "@/convex/_generated/api"
import { useFastQuery } from "@/app/lib/convex/use-fast-query"
import { useUmbrellaMarkets } from "@/app/components/hot-markets/use-umbrella-markets"
import { SiweConvexProvider } from "@/app/lib/convex/siwe-convex-provider"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useExactCompact } from "@/app/lib/currency/use-exact-compact"
import { borrowAssetDetailPath } from "@/app/lib/borrow-routes"
import { fixedDigits } from "@/app/lib/format"
import { PHONE_INDEX_COL, PHONE_INDEX_HEADER, TABLE_HEADER_ROW } from "@/app/lib/ui/table-row-hover"
import {
  DETAIL_CELL_CLASS,
  DETAIL_FIGURE_CLASS,
  DETAIL_HOVER_CLASS,
  DETAIL_HOVER_LAST_CLASS,
  DETAIL_INDEX_CELL_CLASS,
  DETAIL_ROW_CLASS,
  DETAIL_TABLE_CLASS,
} from "@/app/lib/ui/detail-table"
import { SECTION_TITLE_CLASS } from "@/app/lib/ui/type-scale"
import { cn } from "@/lib/utils"

/** One Spoke on a Hub asset, as the Hub reports it: a Borrow or Loop Spoke drawing it, or Umbrella covering it. */
export type SpokeDistributionRow = {
  spoke: string
  name?: string
  slug?: string
  kind?: "cdp" | "umbrella"
  owedUsd: number
  /** What the Spoke can still draw now: its cap room, never more than the Hub's idle liquidity. */
  headroomUsd: number
  /** Borrowed plus what it can still draw (Aave V4's draw cap, as far as the Hub's idle liquidity reaches). */
  drawCapUsd?: number
  /** Borrowed ÷ draw cap. */
  utilizationPct?: number
  /** A Loop Spoke: the loop markets that borrow through it. */
  loop?: boolean
  loopMarkets?: readonly string[]
  /** Umbrella: the cover staked on this asset. */
  stakedUsd?: number
}

/**
 * Where a Hub asset's money goes (Josue, 22 Dec): every Spoke that borrows it — the Borrow Spokes and the Loop Spokes,
 * each with its draw cap (Aave V4's word: what the Hub lets that Spoke take, here borrowed + what it can still draw) and
 * its own utilization (borrowed ÷ draw cap) — then Umbrella, which borrows nothing and holds staked cover. The Borrowed
 * column adds up to the Hub's borrowed figure; the Hub's idle liquidity is stated once under the title. A row's
 * figures are the ones its own page shows.
 */
export function SpokeDistributionSection({
  rows,
  idleUsd,
  symbol,
}: {
  rows: readonly SpokeDistributionRow[]
  idleUsd: number
  symbol: string
}) {
  const { t } = useTranslation()
  const money = useExactCompact()
  const borrowers = useMemo(() => rows.filter((row) => row.kind !== "umbrella").sort((a, b) => b.owedUsd - a.owedUsd), [rows])
  const umbrella = rows.find((row) => row.kind === "umbrella" && (row.stakedUsd ?? 0) > 0)
  const borrowed = borrowers.reduce((sum, row) => sum + Math.max(0, row.owedUsd), 0)
  if (borrowers.length === 0) return null
  return (
    <section aria-label={t("Spoke distribution")} className="space-y-6" data-testid="spoke-distribution">
      <div className="space-y-1.5">
        <h2 className={SECTION_TITLE_CLASS}>{t("Spoke distribution")}</h2>
        <p className="text-[14px] leading-5 text-muted-foreground">
          {t(
            borrowers.length === 1
              ? "{borrowed} of {symbol} borrowed through 1 Spoke · {idle} idle in the Hub"
              : "{borrowed} of {symbol} borrowed through {count} Spokes · {idle} idle in the Hub",
          )
            .replace("{borrowed}", money(borrowed))
            .replace("{symbol}", symbol)
            .replace("{count}", String(borrowers.length))
            .replace("{idle}", money(idleUsd))}
        </p>
      </div>
      <table className={DETAIL_TABLE_CLASS}>
        <colgroup>
          <col className={PHONE_INDEX_COL} />
          <col className="w-auto" />
          <col className="hidden w-[20%] sm:table-column" />
          <col className="w-[24%] sm:w-[15%]" />
          <col className="hidden w-[15%] md:table-column" />
          <col className="w-[22%] sm:w-[14%]" />
        </colgroup>
        <thead>
          <tr className={TABLE_HEADER_ROW}>
            <th className={PHONE_INDEX_HEADER}>#</th>
            <th className="px-2">{t("Spoke")}</th>
            <th className="hidden px-2 sm:table-cell">{t("Share")}</th>
            <th className="px-2">{t("Borrowed")}</th>
            <th
              className="hidden px-2 md:table-cell"
              title={t("What the Hub lets this Spoke borrow: its borrowed plus what it can still draw now.")}
            >
              {t("Draw cap")}
            </th>
            <th className="pl-2 pr-4" title={t("This Spoke's borrowed ÷ its draw cap.")}>
              {t("Utilization")}
            </th>
          </tr>
        </thead>
        <tbody>
          {borrowers.map((row, index) => {
            const share = borrowed > 0 ? (Math.max(0, row.owedUsd) / borrowed) * 100 : 0
            const name = row.name ?? `${row.spoke.slice(0, 6)}…${row.spoke.slice(-4)}`
            const drawCap = row.drawCapUsd ?? row.owedUsd + row.headroomUsd
            const utilization = row.utilizationPct ?? (drawCap > 0 ? (row.owedUsd / drawCap) * 100 : 0)
            return (
              <tr key={row.spoke} className={DETAIL_ROW_CLASS} data-spoke-kind={row.loop ? "loop" : "borrow"}>
                <td className={DETAIL_INDEX_CELL_CLASS}>{index + 1}</td>
                <td className={cn(DETAIL_CELL_CLASS, DETAIL_HOVER_CLASS, "px-2")}>
                  {row.slug && !row.loop ? (
                    <Link
                      href={borrowAssetDetailPath(row.slug)}
                      className="block text-foreground underline-offset-4 [overflow-wrap:anywhere] hover:underline"
                    >
                      {name}
                    </Link>
                  ) : row.loop ? (
                    <Link href="/loop" className="block text-foreground underline-offset-4 [overflow-wrap:anywhere] hover:underline">
                      {name}
                    </Link>
                  ) : (
                    <span className="block text-foreground [overflow-wrap:anywhere]">{name}</span>
                  )}
                  {row.loop && row.loopMarkets?.length ? (
                    <span className="mt-0.5 block text-[12px] leading-4 text-muted-foreground [overflow-wrap:anywhere]">
                      {row.loopMarkets.join(", ")}
                    </span>
                  ) : null}
                </td>
                <td className={cn(DETAIL_CELL_CLASS, DETAIL_HOVER_CLASS, "hidden px-2 sm:table-cell")}>
                  <div className="flex items-center gap-2.5 pr-2">
                    <div className="h-1.5 w-full max-w-[72px] overflow-hidden rounded-full bg-muted">
                      <div className="h-full rounded-full bg-brand" style={{ width: `${Math.max(2, share)}%` }} />
                    </div>
                    <span className={cn(DETAIL_FIGURE_CLASS, "shrink-0")}>{fixedDigits(share, 2)}%</span>
                  </div>
                </td>
                <td className={cn(DETAIL_CELL_CLASS, DETAIL_HOVER_CLASS, "px-2")}>
                  <span className={DETAIL_FIGURE_CLASS}>{money(row.owedUsd)}</span>
                </td>
                <td className={cn(DETAIL_CELL_CLASS, DETAIL_HOVER_CLASS, "hidden px-2 md:table-cell")}>
                  <span className={DETAIL_FIGURE_CLASS}>{money(drawCap)}</span>
                </td>
                <td className={cn(DETAIL_CELL_CLASS, DETAIL_HOVER_LAST_CLASS, "pl-2 pr-4")}>
                  <span className={DETAIL_FIGURE_CLASS}>{fixedDigits(utilization, 2)}%</span>
                </td>
              </tr>
            )
          })}
          {umbrella ? (
            <tr className={DETAIL_ROW_CLASS} data-spoke-kind="umbrella">
              <td className={DETAIL_INDEX_CELL_CLASS}>{borrowers.length + 1}</td>
              <td className={cn(DETAIL_CELL_CLASS, DETAIL_HOVER_CLASS, "px-2")}>
                <Link href="/umbrella" className="block text-foreground underline-offset-4 hover:underline">
                  {t("Umbrella")}
                </Link>
                <span className="mt-0.5 block text-[12px] leading-4 text-muted-foreground">{t("Covers deficits · borrows nothing")}</span>
              </td>
              <td className={cn(DETAIL_CELL_CLASS, DETAIL_HOVER_CLASS, "hidden px-2 sm:table-cell")} />
              {/* Umbrella borrows nothing: its cover reads across the figure columns, never as a Borrowed figure. Three
                  columns from md (Borrowed, Draw cap, Utilization), two below it (Draw cap is hidden there). */}
              {(["hidden md:table-cell", "md:hidden"] as const).map((show, i) => (
                <td
                  key={show}
                  colSpan={i === 0 ? 3 : 2}
                  className={cn(DETAIL_CELL_CLASS, DETAIL_HOVER_LAST_CLASS, "pl-2 pr-4", show)}
                >
                  <span className={DETAIL_FIGURE_CLASS}>{money(umbrella.stakedUsd ?? 0)}</span>{" "}
                  <span className="text-muted-foreground">{t("staked as cover")}</span>
                </td>
              ))}
            </tr>
          ) : null}
        </tbody>
      </table>
    </section>
  )
}

/**
 * The section with its data: a chain mode reads the Hub's split from the index and Umbrella's cover from the chain; the
 * Sandbox reads both from its Hub / Spoke ledger.
 */
export function DetailSpokeDistribution({ slug, symbol }: { slug: string; symbol: string }) {
  return (
    <SiweConvexProvider>
      <ChainSpokeDistribution slug={slug} symbol={symbol} />
    </SiweConvexProvider>
  )
}

function ChainSpokeDistribution({ slug, symbol }: { slug: string; symbol: string }) {
  const data = useFastQuery(api.hubAssets.allocationBySlug, !slug ? "skip" : { slug })
  // Convex keeps no Umbrella figures: on a chain the cover is the stake markets' public read (the stake token's total
  // assets at the oracle price, as on the Umbrella page), loaded after the table; its row joins at the end.
  const { markets: umbrellaMarkets } = useUmbrellaMarkets()
  const key = (data as { slices?: { chainId: number; hub: string; assetId: string }[] } | null | undefined)?.slices?.[0]
  const coverUsd = useMemo(
    () =>
      key
        ? umbrellaMarkets
            .filter(
              (market) =>
                market.chainId === key.chainId &&
                market.hub?.toLowerCase() === key.hub.toLowerCase() &&
                String(market.assetId) === key.assetId,
            )
            .reduce((sum, market) => sum + (market.tvlUsd > 0 ? market.tvlUsd : 0), 0)
        : 0,
    [key, umbrellaMarkets],
  )
  const rows = useMemo<SpokeDistributionRow[]>(
    () => {
      const indexed = (data?.rows ?? [])
        // The Spokes that borrow (Borrow and Loop Spokes) and Umbrella; a Lend Spoke supplies the Hub and a fee receiver
        // takes its fees. Fields the deployed backend does not send yet are worked out from the ones it does.
        .filter(
          (row) =>
            (row.kind === "cdp" && (row.owedUsd > 0 || row.headroomUsd > 0)) ||
            ((row.kind as string) === "umbrella" && ((row as { stakedUsd?: number }).stakedUsd ?? 0) > 0),
        )
        .map((row) => {
          const extra = row as { drawCapUsd?: number; utilizationPct?: number; loop?: boolean; loopMarkets?: string[]; stakedUsd?: number }
          return {
            spoke: row.spoke,
            ...(row.name ? { name: row.name } : {}),
            ...(row.slug ? { slug: row.slug } : {}),
            kind: (row.kind as string) === "umbrella" ? ("umbrella" as const) : ("cdp" as const),
            owedUsd: row.owedUsd,
            headroomUsd: row.headroomUsd,
            ...(extra.drawCapUsd != null ? { drawCapUsd: extra.drawCapUsd } : {}),
            ...(extra.utilizationPct != null ? { utilizationPct: extra.utilizationPct } : {}),
            ...(extra.loop ? { loop: true, loopMarkets: extra.loopMarkets ?? [] } : {}),
            ...(extra.stakedUsd != null ? { stakedUsd: extra.stakedUsd } : {}),
          }
        })
      const hasUmbrella = indexed.some((row) => row.kind === "umbrella")
      return hasUmbrella || coverUsd <= 0
        ? indexed
        : [...indexed, { spoke: "umbrella", kind: "umbrella" as const, owedUsd: 0, headroomUsd: 0, stakedUsd: coverUsd }]
    },
    [coverUsd, data],
  )
  if (!data) return null
  return <SpokeDistributionSection rows={rows} idleUsd={data.idleUsd} symbol={symbol} />
}
