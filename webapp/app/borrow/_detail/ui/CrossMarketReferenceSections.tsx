"use client"

import { useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { TokenBubble } from "@/app/borrow/components/atoms"
import { ActionMetricHelp } from "@/app/components/action-page/action-metric-help"
import { DesktopTableSurface, SortHeaderButton } from "@/app/components/market-table-primitives"
import { AssetCell } from "@/app/components/asset-cell"
import { MarketDetailLink } from "@/app/components/market-detail-link"
import { WalletBalanceCell, useDetailWalletBalances } from "@/app/borrow/_detail/ui/detail-wallet-balances"
import { TickerPriceFlip } from "@/app/lib/ui/token-ticker-price-label"
import { cn } from "@/lib/utils"
import type { BorrowableAssetRef } from "@/app/lib/borrow-detail/cross-market"
import { formatApy } from "@/app/lib/format"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useCurrency } from "@/app/lib/currency/use-currency"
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
import { ASSET_ICON_CLASS, SECTION_TITLE_CLASS, TABLE_CELL_NUMERIC_CLASS } from "@/app/lib/ui/type-scale"

export function AssetsYouCanBorrowSection({
  collateralLabel,
  assets,
}: {
  collateralLabel: string
  assets: BorrowableAssetRef[]
}) {
  const { t } = useTranslation()
  const { compact } = useCurrency()
  const router = useRouter()
  const [sortKey, setSortKey] = useState<"asset" | "apy">("asset")
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("asc")
  const wallet = useDetailWalletBalances()

  const rows = useMemo(() => {
    const direction = sortDirection === "asc" ? 1 : -1
    return [...assets].sort((a, b) => {
      if (sortKey === "apy") return (a.apy - b.apy) * direction
      return a.name.localeCompare(b.name) * direction
    })
  }, [assets, sortDirection, sortKey])

  const toggleSort = (nextKey: "asset" | "apy") => {
    if (sortKey === nextKey) {
      setSortDirection((current) => (current === "asc" ? "desc" : "asc"))
      return
    }
    setSortKey(nextKey)
    setSortDirection(nextKey === "apy" ? "desc" : "asc")
  }

  if (assets.length === 0) return null

  const helpText = t("What assets can be borrowed with {name} as collateral.").replace("{name}", collateralLabel)

  return (
    <section aria-label={t("Assets You Can Borrow")} className="space-y-5">
      <div className="flex items-center gap-1.5">
        <h2 className={SECTION_TITLE_CLASS}>
          {t("Assets You Can Borrow")}
        </h2>
        <ActionMetricHelp text={helpText} topic="Assets You Can Borrow" />
      </div>

      <DesktopTableSurface className="!rounded-none">
        {/* D7: the shared table size, every column as wide as its content so a name is never cut; the row (and the
            asset's name, a link) opens the asset. */}
        <div className="overflow-x-auto">
          <table className="w-full border-separate border-spacing-0 text-[12px]">
            <thead>
              <tr className={TABLE_HEADER_ROW}>
                <th className={cn(TABLE_INDEX_HEADER, "max-xl:hidden")}>#</th>
                <th
                  className="px-3 text-left max-xl:rounded-l-lg max-xl:pl-4"
                  aria-sort={tableAriaSort(sortKey === "asset", sortDirection)}
                >
                  <SortHeaderButton
                    label={t("Asset")}
                    active={sortKey === "asset"}
                    direction={sortDirection}
                    onClick={() => toggleSort("asset")}
                  />
                </th>
                <th
                  className={cn("px-3 text-right", !wallet.connected && "pr-6")}
                  aria-sort={tableAriaSort(sortKey === "apy", sortDirection)}
                >
                  <SortHeaderButton
                    label={t("APY")}
                    active={sortKey === "apy"}
                    direction={sortDirection}
                    onClick={() => toggleSort("apy")}
                  />
                </th>
                {wallet.connected ? <th className="px-3 pr-6 text-right">{t("Wallet balance")}</th> : null}
              </tr>
            </thead>
            <tbody className="divide-y divide-border dark:divide-white/6">
              {rows.map((asset, index) => {
                const held = wallet.connected ? wallet.token(asset.symbol) : null
                return (
                  <tr
                    key={asset.id}
                    className={cn(TABLE_BODY_ROW, "group cursor-pointer transition-colors")}
                    onClick={() => router.push(asset.href)}
                  >
                    <td className={cn(TABLE_INDEX_BODY, TABLE_ROW_HOVER_LEFT, "py-2 max-xl:hidden")}>{index + 1}</td>
                    <td className={cn("py-2 px-3 max-xl:pl-4", TABLE_ROW_HOVER_BG)}>
                      {/* DS1's asset cell: the 32px icon, the name over its ticker (flipping to the supply on hover). */}
                      <AssetCell
                        fullName
                        icon={
                          <TokenBubble
                            visual={asset.visual}
                            size="lg"
                            ring={false}
                            className={cn("bg-transparent", ASSET_ICON_CLASS)}
                          />
                        }
                        name={
                          <MarketDetailLink
                            href={asset.href}
                            onClick={(event) => event.stopPropagation()}
                            className="rounded-sm focus-visible:outline-2 focus-visible:outline-ring"
                          >
                            {asset.name}
                          </MarketDetailLink>
                        }
                        caption={
                          <TickerPriceFlip
                            symbol={asset.symbol}
                            detail={asset.tvlUsd !== undefined ? `${compact(asset.tvlUsd)} ${t("Supply")}` : undefined}
                          />
                        }
                        captionClassName="whitespace-nowrap tabular-nums"
                      />
                    </td>
                    <td
                      className={cn(
                        "py-2 px-3 text-right font-data",
                        TABLE_CELL_NUMERIC_CLASS,
                        held ? TABLE_ROW_HOVER_BG : cn("pr-6", TABLE_ROW_HOVER_RIGHT),
                      )}
                    >
                      {formatApy(asset.apy)}
                    </td>
                    {held ? (
                      <td className={cn("py-2 px-3 pr-6 text-right", TABLE_ROW_HOVER_RIGHT)}>
                        <WalletBalanceCell amount={held.amount} symbol={asset.symbol} usd={held.usd} />
                      </td>
                    ) : null}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </DesktopTableSurface>
    </section>
  )
}
