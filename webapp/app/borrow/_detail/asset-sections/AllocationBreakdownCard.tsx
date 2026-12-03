"use client"

import { poolSymbolsFromId, readablePoolName } from "@/app/lib/pool-names"
import { getTokenIconMeta } from "@/app/lib/token-icons"
import { useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { TokenBubble } from "@/app/borrow/components/atoms"
import { AssetCell, AssetPairIcons } from "@/app/components/asset-cell"
import { ASSET_ICON_CLASS, SECTION_TITLE_CLASS, TABLE_CELL_NUMERIC_CLASS } from "@/app/lib/ui/type-scale"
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
import {
  TABLE_BODY_ROW,
  TABLE_HEADER_ROW,
  TABLE_INDEX_BODY,
  TABLE_INDEX_HEADER,
  TABLE_ROW_HOVER_BG,
  TABLE_ROW_HOVER_LEFT,
  TABLE_ROW_HOVER_RIGHT,
  tableAriaSort,
} from "@/app/lib/ui/table-row-hover"

type Props = { detail: AssetDetail; id?: string }
type SortKey = "pool" | "cf" | "allocation"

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
          {/* D7: the shared table size, every column as wide as its content so a pair's name is never cut; the row (and
              the pair's name, a link) opens the market. A narrow screen scrolls the table. */}
          <div className="overflow-x-auto">
            <table className="w-full border-separate border-spacing-0 text-[12px]">
              <thead>
                <tr className={TABLE_HEADER_ROW}>
                  <th className={cn(TABLE_INDEX_HEADER, "max-xl:hidden")}>#</th>
                  <th
                    className="px-3 text-left max-xl:rounded-l-lg max-xl:pl-4"
                    aria-sort={tableAriaSort(sortKey === "pool", sortDirection)}
                  >
                    <SortHeaderButton
                      label={t("Asset")}
                      active={sortKey === "pool"}
                      direction={sortDirection}
                      onClick={() => toggleSort("pool")}
                    />
                  </th>
                  <th className="px-3 text-right" aria-sort={tableAriaSort(sortKey === "cf", sortDirection)}>
                    <SortHeaderButton
                      label={t("Collateral Factor")}
                      active={sortKey === "cf"}
                      direction={sortDirection}
                      onClick={() => toggleSort("cf")}
                    />
                  </th>
                  <th
                    className={cn("px-3 text-right", !wallet.connected && "pr-6")}
                    aria-sort={tableAriaSort(sortKey === "allocation", sortDirection)}
                  >
                    <SortHeaderButton
                      label={t("Allocation")}
                      active={sortKey === "allocation"}
                      direction={sortDirection}
                      onClick={() => toggleSort("allocation")}
                    />
                  </th>
                  {wallet.connected ? <th className="px-3 pr-6 text-right">{t("Wallet balance")}</th> : null}
                </tr>
              </thead>
              <tbody className="divide-y divide-border dark:divide-white/6">
                {rows.map((row, index) => (
                  <tr
                    key={row.id}
                    className={`${TABLE_BODY_ROW} group cursor-pointer transition-colors`}
                    onClick={() => router.push(row.href)}
                  >
                    <td className={cn(TABLE_INDEX_BODY, TABLE_ROW_HOVER_LEFT, "py-2 max-xl:hidden")}>{index + 1}</td>
                    <td className={cn("py-2 px-3 max-xl:pl-4", TABLE_ROW_HOVER_BG)}>
                      {/* DS1's asset cell: the 32px pair, the pool over its protocol and fee tier, the name whole. */}
                      <AssetCell
                        fullName
                        icon={
                          <AssetPairIcons
                            first={
                              <TokenBubble visual={row.visuals[0]} size="lg" ring={false} className={`bg-transparent ${ASSET_ICON_CLASS}`} />
                            }
                            second={
                              <TokenBubble visual={row.visuals[1]} size="lg" ring={false} className={`bg-transparent ${ASSET_ICON_CLASS}`} />
                            }
                          />
                        }
                        name={
                          <MarketDetailLink
                            href={row.href}
                            onClick={(event) => event.stopPropagation()}
                            className="rounded-sm focus-visible:outline-2 focus-visible:outline-ring"
                          >
                            {row.poolName}
                          </MarketDetailLink>
                        }
                        caption={[row.venueLabel, row.feeTier].filter(Boolean).join(" · ")}
                        captionClassName="whitespace-nowrap"
                      />
                    </td>
                    <td className={cn("py-2 px-3 text-right font-data", TABLE_CELL_NUMERIC_CLASS, TABLE_ROW_HOVER_BG)}>
                      {Math.round(row.collateralFactorPct)}%
                    </td>
                    <td
                      className={cn(
                        "py-2 px-3 text-right font-data",
                        TABLE_CELL_NUMERIC_CLASS,
                        wallet.connected ? TABLE_ROW_HOVER_BG : cn("pr-6", TABLE_ROW_HOVER_RIGHT),
                      )}
                    >
                      {row.sharePct.toFixed(2)}%
                    </td>
                    {wallet.connected ? (
                      <td className={cn("py-2 px-3 pr-6 text-right", TABLE_ROW_HOVER_RIGHT)}>
                        <WalletBalanceCell usd={wallet.lpUsd(row.poolId)} />
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </DesktopTableSurface>
      )}
    </section>
  )
}
