"use client"

import { useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { TokenBubble } from "@/app/borrow/components/atoms"
import { ActionMetricHelp } from "@/app/components/action-page/action-metric-help"
import { DesktopTableSurface, SortHeaderButton } from "@/app/components/market-table-primitives"
import { MarketDetailLink } from "@/app/components/market-detail-link"
import { WalletBalanceCell, useDetailWalletBalances } from "@/app/borrow/_detail/ui/detail-wallet-balances"
import { TickerPriceFlip } from "@/app/lib/ui/token-ticker-price-label"
import { cn } from "@/lib/utils"
import type { BorrowableAssetRef } from "@/app/lib/borrow-detail/cross-market"
import { formatApy } from "@/app/lib/format"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useCurrency } from "@/app/lib/currency/use-currency"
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
import { SECTION_TITLE_CLASS } from "@/app/lib/ui/type-scale"

/**
 * The # shows from xl only: below it the row has no room to spare beside the sidebar. The shared index cell already
 * hides it on phones; this hides it from sm to xl. A plain `max-xl:hidden` would lose to the shared cell's
 * `sm:table-cell`, which comes later in the stylesheet.
 */
const INDEX_XL_ONLY = "sm:max-xl:hidden"

/** The asset's name, a link: the row's 14px text, with a focus ring of its own. */
const NAME_LINK_CLASS = cn(DETAIL_TEXT_CLASS, "rounded-sm focus-visible:outline-2 focus-visible:outline-ring")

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
        {/* The Activity History's look (lib/ui/detail-table.ts): 13px text in one-line rows, 14px figures, a 20px
            icon, no line between rows. Every column is as wide as its content (auto widths, not the fixed ones), so a
            name is never cut and a narrow screen scrolls the table; the row (and the asset's name, a link) opens the
            asset. */}
        <div className="overflow-x-auto">
          <table className={cn(DETAIL_TABLE_CLASS, "table-auto")}>
            <thead>
              <tr className={TABLE_HEADER_ROW}>
                <th className={cn(TABLE_INDEX_HEADER, INDEX_XL_ONLY)}>#</th>
                <th
                  className="px-2 text-left max-xl:rounded-l-lg max-xl:pl-4"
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
                  className={cn("px-2 text-right", !wallet.connected && "pr-4")}
                  aria-sort={tableAriaSort(sortKey === "apy", sortDirection)}
                >
                  <SortHeaderButton
                    label={t("APY")}
                    active={sortKey === "apy"}
                    direction={sortDirection}
                    onClick={() => toggleSort("apy")}
                  />
                </th>
                {wallet.connected ? <th className="pl-2 pr-4 text-right">{t("Wallet balance")}</th> : null}
              </tr>
            </thead>
            <tbody>
              {rows.map((asset, index) => {
                const held = wallet.connected ? wallet.token(asset.symbol) : null
                return (
                  <tr
                    key={asset.id}
                    className={cn(DETAIL_ROW_CLASS, "cursor-pointer")}
                    onClick={() => router.push(asset.href)}
                  >
                    <td className={cn(DETAIL_INDEX_CELL_CLASS, INDEX_XL_ONLY)}>{index + 1}</td>
                    {/* Below xl the # is hidden: the asset starts the row and its hover. */}
                    <td
                      className={cn(
                        DETAIL_CELL_CLASS,
                        DETAIL_HOVER_CLASS,
                        "px-2 max-xl:pl-4 max-xl:group-hover:rounded-l-radius-lg",
                      )}
                    >
                      {/* One line: the 20px icon, the name, then its ticker muted (flipping to the supply on hover). On a
                          phone the ticker is left out: it repeats the name ("GHO GHO") and pushed the table past the
                          screen. */}
                      <div className={DETAIL_ICON_ROW_CLASS}>
                        <TokenBubble
                          visual={asset.visual}
                          size="sm"
                          ring={false}
                          className={cn("bg-transparent", DETAIL_ICON_CLASS)}
                        />
                        <MarketDetailLink
                          href={asset.href}
                          onClick={(event) => event.stopPropagation()}
                          className={NAME_LINK_CLASS}
                        >
                          {asset.name}
                        </MarketDetailLink>
                        <span className={cn(DETAIL_CAPTION_CLASS, "tabular-nums max-sm:hidden")}>
                          <TickerPriceFlip
                            symbol={asset.symbol}
                            detail={asset.tvlUsd !== undefined ? `${compact(asset.tvlUsd)} ${t("Supply")}` : undefined}
                          />
                        </span>
                      </div>
                    </td>
                    <td
                      className={cn(
                        DETAIL_CELL_CLASS,
                        DETAIL_FIGURE_CLASS,
                        "text-right",
                        held ? cn("px-2", DETAIL_HOVER_CLASS) : cn("pl-2 pr-4", DETAIL_HOVER_LAST_CLASS),
                      )}
                    >
                      {formatApy(asset.apy)}
                    </td>
                    {held ? (
                      <td className={cn(DETAIL_CELL_CLASS, DETAIL_HOVER_LAST_CLASS, "pl-2 pr-4 text-right")}>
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
