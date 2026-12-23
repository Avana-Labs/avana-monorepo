"use client"

import { shortAddress } from "@/app/lib/short-address"
import Link from "next/link"
import { Umbrella } from "lucide-react"
import { useMemo, useState } from "react"
import { api } from "@/convex/_generated/api"
import { useFastQuery } from "@/app/lib/convex/use-fast-query"
import { useUmbrellaMarkets } from "@/app/components/hot-markets/use-umbrella-markets"
import { SiweConvexProvider } from "@/app/lib/convex/siwe-convex-provider"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useExactCompact } from "@/app/lib/currency/use-exact-compact"
import { borrowAssetDetailPath } from "@/app/lib/borrow-routes"
import { borrowSpokeName } from "@/app/lib/borrow-market-rows"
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
import { VenueIcon } from "@/app/portfolio-2/tabs/group-primitives"
import { PhoneFigureColumnCell, PhoneFigureColumnHeader } from "@/app/components/market-table-primitives"

type PhoneFigure = "borrowed" | "share" | "drawCap" | "utilization"

/** A Spoke's name and caption: each on its one line, never wrapped to a third (Josue, 22 Dec 2026). */
const NAME_LINE = "block min-w-0 truncate"
const NAME_LINK = cn(NAME_LINE, "tap-area-y relative text-foreground underline-offset-4 [--tap-min:24px] hover:underline")
const CAPTION_LINE = cn(NAME_LINE, "mt-0.5 text-[12px] leading-4 text-muted-foreground")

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
  /** The Hub's borrowing through Spokes no Borrow page lists: named as such, never after a Borrow Spoke (E5). */
  other?: boolean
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
  // The sentence counts the Spokes that borrow: a listed Spoke with nothing owed is not "borrowed through" (23 Dec).
  const borrowing = borrowers.filter((row) => row.owedUsd > 0).length
  // Phones keep #, the Spoke and one figure its header's menu picks, as Earn's lists do (C41/C42).
  const [phoneFigure, setPhoneFigure] = useState<PhoneFigure>("borrowed")
  const phoneFigures = [
    { id: "borrowed", label: t("Borrowed") },
    { id: "share", label: t("Share") },
    { id: "drawCap", label: t("Draw cap") },
    { id: "utilization", label: t("Utilization") },
  ] as const
  if (borrowers.length === 0) return null
  return (
    <section aria-label={t("Spoke distribution")} className="space-y-6" data-testid="spoke-distribution">
      <div className="space-y-1.5">
        <h2 className={SECTION_TITLE_CLASS}>{t("Spoke distribution")}</h2>
        <p className="text-[14px] leading-5 text-muted-foreground">
          {t(
            borrowing === 1
              ? "{borrowed} of {symbol} borrowed through 1 Spoke · {idle} idle in the Hub"
              : "{borrowed} of {symbol} borrowed through {count} Spokes · {idle} idle in the Hub",
          )
            .replace("{borrowed}", money(borrowed))
            .replace("{symbol}", symbol)
            .replace("{count}", String(borrowing))
            .replace("{idle}", money(idleUsd))}
        </p>
      </div>
      <table className={DETAIL_TABLE_CLASS}>
        <colgroup>
          <col className={PHONE_INDEX_COL} />
          <col className="w-auto" />
          <col className="w-[30%] sm:hidden" />
          {/* The name column takes the rest: wide enough for the longest Spoke name on one line beside its logo. */}
          <col className="hidden w-[16%] sm:table-column" />
          <col className="hidden w-[14%] sm:table-column" />
          <col className="hidden w-[14%] md:table-column" />
          <col className="hidden w-[14%] sm:table-column" />
        </colgroup>
        <thead>
          <tr className={TABLE_HEADER_ROW}>
            <th className={PHONE_INDEX_HEADER}>#</th>
            <th className="px-2">{t("Spoke")}</th>
            <PhoneFigureColumnHeader options={phoneFigures} value={phoneFigure} onChange={setPhoneFigure} />
            <th className="hidden px-2 sm:table-cell">{t("Share")}</th>
            <th className="hidden px-2 sm:table-cell">{t("Borrowed")}</th>
            <th
              className="hidden px-2 md:table-cell"
              title={t("What the Hub lets this Spoke borrow: its borrowed plus what it can still draw now.")}
            >
              {t("Draw cap")}
            </th>
            <th className="hidden pl-2 pr-4 sm:table-cell" title={t("This Spoke's borrowed ÷ its draw cap.")}>
              {t("Utilization")}
            </th>
          </tr>
        </thead>
        <tbody>
          {borrowers.map((row, index) => {
            const share = borrowed > 0 ? (Math.max(0, row.owedUsd) / borrowed) * 100 : 0
            const name = row.other ? t("Other Spokes") : (row.name ?? shortAddress(row.spoke))
            const drawCap = row.drawCapUsd ?? row.owedUsd + row.headroomUsd
            const utilization = row.utilizationPct ?? (drawCap > 0 ? (row.owedUsd / drawCap) * 100 : 0)
            return (
              <tr key={row.spoke} className={DETAIL_ROW_CLASS} data-spoke-kind={row.loop ? "loop" : "borrow"}>
                <td className={DETAIL_INDEX_CELL_CLASS}>{index + 1}</td>
                <td className={cn(DETAIL_CELL_CLASS, DETAIL_HOVER_CLASS, "px-2")}>
                  {/* The venue's logo before the Spoke's name, as the Borrow Spoke headers and Portfolio draw it. */}
                  <div className="flex min-w-0 items-center gap-2.5">
                    <VenueIcon venue={name} />
                    <div className="min-w-0">
                      {row.slug && !row.loop ? (
                        <Link href={borrowAssetDetailPath(row.slug)} className={NAME_LINK} title={name}>
                          {name}
                        </Link>
                      ) : row.loop ? (
                        <Link href="/loop" className={NAME_LINK} title={name}>
                          {name}
                        </Link>
                      ) : (
                        <span className={cn(NAME_LINE, "text-foreground")} title={name}>
                          {name}
                        </span>
                      )}
                      {row.loop && row.loopMarkets?.length ? (
                        <span className={CAPTION_LINE} title={row.loopMarkets.join(", ")}>
                          {row.loopMarkets.join(", ")}
                        </span>
                      ) : row.other ? (
                        <span className={CAPTION_LINE}>{t("Not listed on Borrow")}</span>
                      ) : null}
                    </div>
                  </div>
                </td>
                <PhoneFigureColumnCell className={DETAIL_CELL_CLASS}>
                  <span className={DETAIL_FIGURE_CLASS}>
                    {phoneFigure === "share"
                      ? `${fixedDigits(share, 2)}%`
                      : phoneFigure === "drawCap"
                        ? money(drawCap)
                        : phoneFigure === "utilization"
                          ? `${fixedDigits(utilization, 2)}%`
                          : money(row.owedUsd)}
                  </span>
                </PhoneFigureColumnCell>
                <td className={cn(DETAIL_CELL_CLASS, DETAIL_HOVER_CLASS, "hidden px-2 sm:table-cell")}>
                  <div className="flex items-center gap-2">
                    <div className="h-1.5 w-full max-w-[36px] overflow-hidden rounded-full bg-muted">
                      <div className="h-full rounded-full bg-brand" style={{ width: `${Math.max(2, share)}%` }} />
                    </div>
                    <span className={cn(DETAIL_FIGURE_CLASS, "shrink-0")}>{fixedDigits(share, 2)}%</span>
                  </div>
                </td>
                <td className={cn(DETAIL_CELL_CLASS, DETAIL_HOVER_CLASS, "hidden px-2 sm:table-cell")}>
                  <span className={DETAIL_FIGURE_CLASS}>{money(row.owedUsd)}</span>
                </td>
                <td className={cn(DETAIL_CELL_CLASS, DETAIL_HOVER_CLASS, "hidden px-2 md:table-cell")}>
                  <span className={DETAIL_FIGURE_CLASS}>{money(drawCap)}</span>
                </td>
                <td className={cn(DETAIL_CELL_CLASS, DETAIL_HOVER_LAST_CLASS, "hidden pl-2 pr-4 sm:table-cell")}>
                  <span className={DETAIL_FIGURE_CLASS}>{fixedDigits(utilization, 2)}%</span>
                </td>
              </tr>
            )
          })}
          {umbrella ? (
            <tr className={DETAIL_ROW_CLASS} data-spoke-kind="umbrella">
              <td className={DETAIL_INDEX_CELL_CLASS}>{borrowers.length + 1}</td>
              <td className={cn(DETAIL_CELL_CLASS, DETAIL_HOVER_CLASS, "px-2")}>
                <div className="flex min-w-0 items-center gap-2.5">
                  <span aria-hidden className="grid size-[22px] shrink-0 place-items-center rounded-full bg-muted text-muted-foreground">
                    <Umbrella className="size-3.5" />
                  </span>
                  <div className="min-w-0">
                    <Link href="/umbrella" className={NAME_LINK}>
                      {t("Umbrella")}
                    </Link>
                    <span className={CAPTION_LINE}>{t("Covers deficits · borrows nothing")}</span>
                  </div>
                </div>
              </td>
              {/* A phone: the cover in its one figure column, whatever figure the menu picked. */}
              <PhoneFigureColumnCell className={DETAIL_CELL_CLASS}>
                <span className={DETAIL_FIGURE_CLASS}>{money(umbrella.stakedUsd ?? 0)}</span>
              </PhoneFigureColumnCell>
              <td className={cn(DETAIL_CELL_CLASS, DETAIL_HOVER_CLASS, "hidden px-2 sm:table-cell")} />
              {/* Umbrella borrows nothing: its cover reads across the figure columns, never as a Borrowed figure. Three
                  columns from md (Borrowed, Draw cap, Utilization), two from sm (Draw cap is hidden there). */}
              {(["hidden md:table-cell", "hidden sm:table-cell md:hidden"] as const).map((show, i) => (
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
                market.active &&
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
          const extra = row as {
            drawCapUsd?: number
            utilizationPct?: number
            loop?: boolean
            loopMarkets?: string[]
            stakedUsd?: number
            other?: boolean
          }
          return {
            spoke: row.spoke,
            // A Spoke with a Borrow page reads the name Borrow gives it ("Uniswap v4 Dynamic Blue-chip", never the
            // listing's "Uniswap v4 Loop Blue-chip" beside it: one Spoke, one name, B13).
            ...(row.name ? { name: row.slug ? borrowSpokeName(row.name) : row.name } : {}),
            ...(row.slug ? { slug: row.slug } : {}),
            kind: (row.kind as string) === "umbrella" ? ("umbrella" as const) : ("cdp" as const),
            owedUsd: row.owedUsd,
            headroomUsd: row.headroomUsd,
            ...(extra.drawCapUsd != null ? { drawCapUsd: extra.drawCapUsd } : {}),
            ...(extra.utilizationPct != null ? { utilizationPct: extra.utilizationPct } : {}),
            ...(extra.loop ? { loop: true, loopMarkets: extra.loopMarkets ?? [] } : {}),
            ...(extra.stakedUsd != null ? { stakedUsd: extra.stakedUsd } : {}),
            ...(extra.other ? { other: true } : {}),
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
