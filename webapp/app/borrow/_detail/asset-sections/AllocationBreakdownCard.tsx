"use client"

import { poolSymbolsFromId, readablePoolName } from "@/app/lib/pool-names"
import { getTokenIconMeta } from "@/app/lib/token-icons"
import { useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { TokenBubble } from "@/app/borrow/components/atoms"
import { SECTION_TITLE_CLASS } from "@/app/lib/ui/type-scale"
import { MarketDetailLink } from "@/app/components/market-detail-link"
import { WalletBalanceCell, useDetailWalletBalances } from "@/app/borrow/_detail/ui/detail-wallet-balances"
import { cn } from "@/lib/utils"
import { ActionMetricHelp } from "@/app/components/action-page/action-metric-help"
import {
  DesktopTableSurface,
  SortHeaderButton,
} from "@/app/components/market-table-primitives"
import type { AssetDetail } from "@/app/lib/borrow-detail"
import { resolveCollateralForAsset } from "@/app/lib/borrow-detail/cross-market"
import { borrowMarketDetailPath } from "@/app/lib/borrow-routes"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { TABLE_HEADER_ROW, TABLE_INDEX_HEADER, tableAriaSort } from "@/app/lib/ui/table-row-hover"
import {
  DETAIL_CAPTION_CLASS,
  DETAIL_CELL_CLASS,
  DETAIL_FIGURE_CLASS,
  DETAIL_HOVER_CLASS,
  DETAIL_HOVER_LAST_CLASS,
  DETAIL_ICON_CLASS,
  DETAIL_ICON_ROW_CLASS,
  DETAIL_INDEX_CELL_CLASS,
  DETAIL_ROW_CLASS,
  DETAIL_TABLE_CLASS,
  DETAIL_TEXT_CLASS,
} from "@/app/lib/ui/detail-table"

type Props = { detail: AssetDetail; id?: string }
type SortKey = "pool" | "cf" | "allocation"

/**
 * The # shows from xl only: below it the row has no room to spare beside the sidebar. The shared index cell already
 * hides it on phones; this hides it from sm to xl. A plain `max-xl:hidden` would lose to the shared cell's
 * `sm:table-cell`, which comes later in the stylesheet.
 */
const INDEX_XL_ONLY = "sm:max-xl:hidden"

/** The pair's name, a link: the row's 14px text, with a focus ring of its own. */
const NAME_LINK_CLASS = cn(DETAIL_TEXT_CLASS, "rounded-sm focus-visible:outline-2 focus-visible:outline-ring")

/** A pair's token icon: 20px, bare (no ring or plate). */
const PAIR_ICON_CLASS = cn("bg-transparent", DETAIL_ICON_CLASS)

function poolIdFromAllocationRow(assetId: string, rowId: string) {
  const prefix = `${assetId}-`
  return rowId.startsWith(prefix) ? rowId.slice(prefix.length) : rowId
}

function marketHrefForAllocationRow(assetId: string, rowId: string) {
  return borrowMarketDetailPath(poolIdFromAllocationRow(assetId, rowId))
}

/** A token's bubble visual with its real icon. */
function tokenVisual(symbol: string) {
  const meta = getTokenIconMeta(symbol)
  return {
    symbol: meta.symbol,
    shortLabel: meta.symbol.slice(0, 4),
    bgClass: meta.bgClass,
    textClass: meta.textClass,
    iconUrl: meta.iconUrl,
  }
}

export function AllocationBreakdownCard({ detail, id }: Props) {
  const { t } = useTranslation()
  const router = useRouter()
  const [sortKey, setSortKey] = useState<SortKey>("allocation")
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("desc")
  const wallet = useDetailWalletBalances()

  const helpText = t("Assets that can be used as collateral to borrow {symbol} from this market.").replace(
    "{symbol}",
    detail.hero.symbol,
  )

  const collateralFactorByPoolId = useMemo(() => {
    const map = new Map<string, number>()
    for (const market of resolveCollateralForAsset(detail.row)) {
      map.set(market.id, market.collateralFactorPct)
    }
    // Prefer Convex-hydrated CF on allocation rows when present.
    for (const row of detail.allocation) {
      if (row.collateralFactorPct === undefined) continue
      const poolId = poolIdFromAllocationRow(detail.row.id, row.id)
      map.set(poolId, row.collateralFactorPct)
    }
    return map
  }, [detail.allocation, detail.row])

  const rows = useMemo(() => {
    const direction = sortDirection === "asc" ? 1 : -1
    return [...detail.allocation]
      .map((row) => {
        const poolId = poolIdFromAllocationRow(detail.row.id, row.id)
        // Pool ids can reach this table unformatted ("univ4-loop-USDC-USDT"): show the pair and its token icons.
        const symbols = poolSymbolsFromId(row.poolName)
        return {
          ...row,
          poolName: readablePoolName(row.poolName),
          // A row's own visuals without an icon take the token's icon by symbol, so no pair shows bare letters.
          visuals: symbols
            ? ([tokenVisual(symbols[0]), tokenVisual(symbols[1])] as typeof row.visuals)
            : (row.visuals.map((visual) =>
                visual.iconUrl || !visual.symbol ? visual : { ...visual, ...tokenVisual(visual.symbol) },
              ) as typeof row.visuals),
          poolId,
          href: marketHrefForAllocationRow(detail.row.id, row.id),
          collateralFactorPct: collateralFactorByPoolId.get(poolId) ?? 0,
        }
      })
      .sort((a, b) => {
        switch (sortKey) {
          case "cf":
            return (a.collateralFactorPct - b.collateralFactorPct) * direction
          case "allocation":
            return (a.sharePct - b.sharePct) * direction
          case "pool":
          default:
            return a.poolName.localeCompare(b.poolName) * direction
        }
      })
  }, [collateralFactorByPoolId, detail.allocation, detail.row.id, sortDirection, sortKey])

  const toggleSort = (nextKey: SortKey) => {
    if (sortKey === nextKey) {
      setSortDirection((current) => (current === "asc" ? "desc" : "asc"))
      return
    }
    setSortKey(nextKey)
    setSortDirection(nextKey === "pool" ? "asc" : "desc")
  }

  return (
    <section id={id} aria-label={t("Supported Collateral")} className="space-y-5">
      <div className="flex items-center gap-1.5">
        <h2 className={SECTION_TITLE_CLASS}>
          {t("Supported Collateral")}
        </h2>
        <ActionMetricHelp text={helpText} topic="Supported Collateral" />
      </div>

      {rows.length === 0 ? (
        <p className="text-[13px] text-muted-foreground dark:text-white/44">
          {t("No pools currently expose {symbol} as a borrow asset.").replace("{symbol}", detail.hero.symbol)}
        </p>
      ) : (
        <DesktopTableSurface className="!rounded-none">
          {/* The Activity History's look (lib/ui/detail-table.ts): 13px text in one-line rows, 14px figures, 20px
              icons, no line between rows. Every column is as wide as its content (auto widths, not the fixed ones), so
              a pair's name is never cut and a narrow screen scrolls the table; the row (and the pair's name, a link)
              opens the market. */}
          <div className="overflow-x-auto">
            <table className={cn(DETAIL_TABLE_CLASS, "table-auto")}>
              <thead>
                <tr className={TABLE_HEADER_ROW}>
                  <th className={cn(TABLE_INDEX_HEADER, INDEX_XL_ONLY)}>#</th>
                  <th
                    className="px-2 text-left max-xl:rounded-l-lg max-xl:pl-4"
                    aria-sort={tableAriaSort(sortKey === "pool", sortDirection)}
                  >
                    <SortHeaderButton
                      label={t("Asset")}
                      active={sortKey === "pool"}
                      direction={sortDirection}
                      onClick={() => toggleSort("pool")}
                    />
                  </th>
                  <th className="px-2 text-right" aria-sort={tableAriaSort(sortKey === "cf", sortDirection)}>
                    <SortHeaderButton
                      label={t("Collateral Factor")}
                      active={sortKey === "cf"}
                      direction={sortDirection}
                      onClick={() => toggleSort("cf")}
                    />
                  </th>
                  <th
                    className={cn("px-2 text-right", !wallet.connected && "pr-4")}
                    aria-sort={tableAriaSort(sortKey === "allocation", sortDirection)}
                  >
                    <SortHeaderButton
                      label={t("Allocation")}
                      active={sortKey === "allocation"}
                      direction={sortDirection}
                      onClick={() => toggleSort("allocation")}
                    />
                  </th>
                  {wallet.connected ? <th className="pl-2 pr-4 text-right">{t("Wallet balance")}</th> : null}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, index) => {
                  const caption = [row.venueLabel, row.feeTier].filter(Boolean).join(" · ")
                  return (
                    <tr
                      key={row.id}
                      className={cn(DETAIL_ROW_CLASS, "cursor-pointer")}
                      onClick={() => router.push(row.href)}
                    >
                      <td className={cn(DETAIL_INDEX_CELL_CLASS, INDEX_XL_ONLY)}>{index + 1}</td>
                      {/* Below xl the # is hidden: the pair starts the row and its hover. */}
                      <td
                        className={cn(
                          DETAIL_CELL_CLASS,
                          DETAIL_HOVER_CLASS,
                          "px-2 max-xl:pl-4 max-xl:group-hover:rounded-l-radius-lg",
                        )}
                      >
                        {/* One line: the pair's two 20px icons (the second over the first, as the Activity History draws
                            an LP pair), the pool's name, then its protocol and fee tier muted. */}
                        <div className={DETAIL_ICON_ROW_CLASS}>
                          <span className="flex shrink-0 items-center" aria-hidden>
                            <TokenBubble visual={row.visuals[0]} size="sm" ring={false} className={PAIR_ICON_CLASS} />
                            <TokenBubble
                              visual={row.visuals[1]}
                              size="sm"
                              ring={false}
                              className={cn("-ml-1.5", PAIR_ICON_CLASS)}
                            />
                          </span>
                          <MarketDetailLink
                            href={row.href}
                            onClick={(event) => event.stopPropagation()}
                            className={NAME_LINK_CLASS}
                          >
                            {row.poolName}
                          </MarketDetailLink>
                          {caption ? <span className={DETAIL_CAPTION_CLASS}>{caption}</span> : null}
                        </div>
                      </td>
                      <td className={cn(DETAIL_CELL_CLASS, DETAIL_FIGURE_CLASS, DETAIL_HOVER_CLASS, "px-2 text-right")}>
                        {Math.round(row.collateralFactorPct)}%
                      </td>
                      <td
                        className={cn(
                          DETAIL_CELL_CLASS,
                          DETAIL_FIGURE_CLASS,
                          "text-right",
                          wallet.connected ? cn("px-2", DETAIL_HOVER_CLASS) : cn("pl-2 pr-4", DETAIL_HOVER_LAST_CLASS),
                        )}
                      >
                        {row.sharePct.toFixed(2)}%
                      </td>
                      {wallet.connected ? (
                        <td className={cn(DETAIL_CELL_CLASS, DETAIL_HOVER_LAST_CLASS, "pl-2 pr-4 text-right")}>
                          <WalletBalanceCell usd={wallet.lpUsd(row.poolId)} />
                        </td>
                      ) : null}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </DesktopTableSurface>
      )}
    </section>
  )
}
