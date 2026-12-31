"use client"

import { useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { TokenBubble } from "@/app/borrow/components/atoms"
import { ActionMetricHelp } from "@/app/components/action-page/action-metric-help"
import {
  DesktopTableSurface,
  PhoneFigureColumnCell,
  PhoneFigureColumnHeader,
  SortHeaderButton,
} from "@/app/components/market-table-primitives"
import { MarketDetailLink } from "@/app/components/market-detail-link"
import { WalletBalanceCell, useDetailWalletBalances } from "@/app/borrow/_detail/ui/detail-wallet-balances"
import { TickerPriceFlip } from "@/app/lib/ui/token-ticker-price-label"
import { nameRepeatsTicker, tokenRowName } from "@/app/lib/markets/token-names"
import { formatTokenDisplaySymbol } from "@/app/lib/token-icons"
import { cn } from "@/lib/utils"
import type { BorrowableAssetRef } from "@/app/lib/borrow-detail/cross-market"
import { formatApy } from "@/app/lib/format"
import { borrowApyFigures, riskPremiumLabel } from "@/app/lib/borrow-market-rows"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { PHONE_INDEX_HEADER, TABLE_HEADER_ROW, tableAriaSort } from "@/app/lib/ui/table-row-hover"
import {
  DETAIL_CAPTION_CLASS,
  DETAIL_CELL_CLASS,
  DETAIL_FIGURE_CLASS,
  DETAIL_HOVER_CLASS,
  DETAIL_HOVER_LAST_CLASS,
  DETAIL_ICON_CLASS,
  DETAIL_ICON_ROW_CLASS,
  DETAIL_INDEX_CELL_CLASS,
  DETAIL_PIN_BODY,
  DETAIL_PIN_HEADER,
  DETAIL_ROW_CLASS,
  DETAIL_SLIDE_BOX,
  DETAIL_TABLE_CLASS,
  DETAIL_TEXT_CLASS,
} from "@/app/lib/ui/detail-table"
import { SECTION_TITLE_CLASS } from "@/app/lib/ui/type-scale"

/** The # hides from 1024 to 1279, beside the sidebar; below 1024 every column shows and the table slides. */
const INDEX_XL_ONLY = "lg:max-xl:hidden"

const NAME_LINK_CLASS = cn(DETAIL_TEXT_CLASS, "rounded-sm focus-visible:outline-2 focus-visible:outline-ring")

function rateOn(aprPct: number, premiumBps: number | undefined) {
  const premiumAprPct =
    premiumBps != null && Number.isFinite(premiumBps) && premiumBps > 0 ? (aprPct * premiumBps) / (10_000 + premiumBps) : 0
  const rate = borrowApyFigures(aprPct, premiumAprPct)
  return { baseApyPct: rate.baseApyPct, premiumLabel: riskPremiumLabel(rate.premiumApyPct) }
}

export function AssetsYouCanBorrowSection({
  collateralLabel,
  assets,
  premiumBps,
}: {
  collateralLabel: string
  assets: BorrowableAssetRef[]
  /** This collateral's risk premium (bps), inside each row's `apy`. */
  premiumBps?: number
}) {
  const { t } = useTranslation()
  const { compact } = useCurrency()
  const router = useRouter()
  const [sortKey, setSortKey] = useState<"asset" | "apy">("asset")
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("asc")
  const wallet = useDetailWalletBalances()
  const [phoneFigure, setPhoneFigure] = useState<"apy" | "wallet">("apy")
  const shownPhoneFigure = phoneFigure === "wallet" && wallet.connected ? "wallet" : "apy"
  const phoneFigures = [
    { id: "apy" as const, label: t("Borrow APY") },
    ...(wallet.connected ? [{ id: "wallet" as const, label: t("Wallet balance") }] : []),
  ]

  const rows = useMemo(() => {
    const direction = sortDirection === "asc" ? 1 : -1
    return [...assets].sort((a, b) => {
      if (sortKey === "apy") return (a.apy - b.apy) * direction
      return tokenRowName(a.name, a.symbol).localeCompare(tokenRowName(b.name, b.symbol)) * direction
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
    <section aria-label={t("Assets you can borrow")} className="space-y-5">
      <div className="flex items-center gap-1.5 pb-2">
        <h2 className={cn(SECTION_TITLE_CLASS, "mb-0")}>
          {t("Assets you can borrow")}
        </h2>
        <ActionMetricHelp text={helpText} topic="Assets you can borrow" />
      </div>

      <DesktopTableSurface className="!rounded-none">
        {/* The Activity History's look (lib/ui/detail-table.ts): 13px text in one-line rows, 14px figures, a 20px
            icon, no line between rows. Every column is as wide as its content (auto widths, not the fixed ones), so a
            name is never cut and a narrow screen scrolls the table; the row (and the asset's name, a link) opens the
            asset. */}
        <div className={cn("overflow-x-auto", DETAIL_SLIDE_BOX)}>
          <table className={cn(DETAIL_TABLE_CLASS, "table-auto max-lg:min-w-[480px]")}>
            <thead>
              <tr className={TABLE_HEADER_ROW}>
                <th className={cn(PHONE_INDEX_HEADER, INDEX_XL_ONLY)}>#</th>
                <th
                  className={cn("px-2 text-left lg:max-xl:rounded-s-lg lg:max-xl:pl-4", DETAIL_PIN_HEADER)}
                  aria-sort={tableAriaSort(sortKey === "asset", sortDirection)}
                >
                  <SortHeaderButton
                    label={t("Asset")}
                    active={sortKey === "asset"}
                    direction={sortDirection}
                    onClick={() => toggleSort("asset")}
                  />
                </th>
                <PhoneFigureColumnHeader options={phoneFigures} value={shownPhoneFigure} onChange={setPhoneFigure} />
                <th
                  className={cn("px-2 text-right", !wallet.connected && "pr-4")}
                  aria-sort={tableAriaSort(sortKey === "apy", sortDirection)}
                >
                  <SortHeaderButton
                    label={t("Borrow APY")}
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
                const rate = rateOn(asset.apy, premiumBps)
                const name = tokenRowName(asset.name, asset.symbol)
                const rateCell = (
                  <>
                    {formatApy(rate.baseApyPct)}
                    {rate.premiumLabel ? (
                      <span className="block text-[12px] text-success" data-testid="risk-premium-label">
                        {rate.premiumLabel}
                      </span>
                    ) : null}
                  </>
                )
                return (
                  <tr
                    key={asset.id}
                    className={cn(DETAIL_ROW_CLASS, "cursor-pointer")}
                    onClick={() => router.push(asset.href)}
                  >
                    <td className={cn(DETAIL_INDEX_CELL_CLASS, INDEX_XL_ONLY)}>{index + 1}</td>
                    {/* From 1024 to 1279 the # is hidden: the asset starts the row and its hover. */}
                    <td
                      className={cn(
                        DETAIL_CELL_CLASS,
                        DETAIL_HOVER_CLASS,
                        "px-2 lg:max-xl:pl-4 lg:max-xl:group-hover:rounded-s-radius-lg",
                        DETAIL_PIN_BODY,
                      )}
                    >
                      {/* One line: the 20px icon, the name, then its ticker muted (flipping to the supply on hover). The
                          ticker is left out when the name is the ticker again ("GHO"), and on a phone, where it pushed
                          the table past the screen. */}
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
                          {name}
                        </MarketDetailLink>
                        {nameRepeatsTicker(name, formatTokenDisplaySymbol(asset.symbol)) ? null : (
                          <span className={cn(DETAIL_CAPTION_CLASS, "tabular-nums max-sm:hidden")}>
                            <TickerPriceFlip
                              symbol={asset.symbol}
                              detail={asset.tvlUsd !== undefined ? `${compact(asset.tvlUsd)} ${t("Supply")}` : undefined}
                            />
                          </span>
                        )}
                      </div>
                    </td>
                    <PhoneFigureColumnCell className={DETAIL_CELL_CLASS}>
                      {shownPhoneFigure === "wallet" ? (
                        held ? (
                          <WalletBalanceCell amount={held.amount} symbol={asset.symbol} usd={held.usd} />
                        ) : (
                          <span className={DETAIL_FIGURE_CLASS}>—</span>
                        )
                      ) : (
                        <span className={DETAIL_FIGURE_CLASS}>{rateCell}</span>
                      )}
                    </PhoneFigureColumnCell>
                    <td
                      className={cn(
                        DETAIL_CELL_CLASS,
                        DETAIL_FIGURE_CLASS,
                        "text-right",
                        held ? cn("px-2", DETAIL_HOVER_CLASS) : cn("pl-2 pr-4", DETAIL_HOVER_LAST_CLASS),
                      )}
                    >
                      {rateCell}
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
