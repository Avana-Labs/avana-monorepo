"use client"

import { fixedDigits } from "@/app/lib/format"
import { memo, useMemo, useState } from "react"
import { MarketDetailLink } from "@/app/components/market-detail-link"
import { CapacityFilled } from "@/app/components/capacity-filled"
import { useRouter } from "next/navigation"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { formatTokenQuantity } from "@/app/lib/currency/format"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import {
  DesktopTableSurface,
  HoverActionGroup,
  PhoneFigureCell,
  PhoneFigureMenu,
  ScrollableTable,
  SortHeaderButton,
} from "@/app/components/market-table-primitives"
import type { BorrowableAsset } from "@/app/lib/data/borrow-domain"
import { borrowApyPct, borrowableListPremiumLabel } from "@/app/lib/borrow-market-rows"
import { borrowAssetDetailPath } from "@/app/lib/borrow-routes"
import { TokenBubble } from "./atoms"
import { AssetCell } from "@/app/components/asset-cell"
import { ASSET_ICON_CLASS } from "@/app/lib/ui/type-scale"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { cn } from "@/lib/utils"
import { TickerPriceFlip } from "@/app/lib/ui/token-ticker-price-label"
import { Button } from "@/components/ui/button"
import { RowActionContent } from "@/app/components/row-action-content"
import { RowMoreMenu } from "@/app/components/row-more-menu"
import { TableWalletBalanceCell, repayDebtHref, swapFromHref, useDetailWalletBalances, useWalletConnected } from "@/app/borrow/_detail/ui/detail-wallet-balances"
import { actionPagePath } from "@/app/lib/action-system/contracts"

import {
  TABLE_ACTION_BUTTON,
  TABLE_BODY_ROW,
  TABLE_CELL_INDEX,
  TABLE_CELL_NUMERIC,
  TABLE_CELL_PADDING,
  TABLE_CELL_PADDING_LEADING,
  TABLE_CELL_PADDING_TRAILING,
  TABLE_CELL_SECONDARY,
  TABLE_CELL_SECONDARY_UNCOLORED,
  TABLE_HEADER_CELL,
  TABLE_HEADER_ROW,
  TABLE_PHONE_FIGURE_CELL,
  tableAriaSort,
  TABLE_ROW_HOVER_BG,
  TABLE_ROW_HOVER_RIGHT,
  fittedTableLayouts,
  TABLE_PHONE_INDEX_CELL,
  tableStickyCell,
} from "@/app/lib/ui/table-row-hover"
import { NAV_FORWARD } from "@/app/components/page-transition"
import { MorphPart, useMorphSource } from "@/app/components/morph"
import { heroVenueLabel } from "@/app/components/hero-contract-line"

type BorrowableAssetsTableProps = {
  rows: BorrowableAsset[]
  onBorrow: (asset: BorrowableAsset) => void
}

export function BorrowableAssetsPanel({ rows, onBorrow }: BorrowableAssetsTableProps) {
  const { t } = useTranslation()
  if (rows.length === 0) {
    return (
      <div className="rounded-radius-md border border-dashed border-border bg-surface-raised/50 px-6 py-10 text-center text-[13px] text-muted-foreground">
        {t("No assets match your filter.")}
      </div>
    )
  }

  return <LoanAssetsSection assets={rows} onBorrow={onBorrow} embedded />
}

// Memoized loan-variant row: reads price via the reactive `useCanonicalPriceFor` hook
// and pulls router/currency/translation from hooks internally, so the only props are
// stable (asset, index, onBorrow) and React.memo can skip unchanged rows.
/**
 * The share of this Spoke's draw cap it has borrowed: borrowed ÷ (borrowed + still drawable), the same two figures
 * as the row's "Draw cap" caption and services/convex `assetSnapshot`. Never the Hub-wide utilization a Spoke row
 * used to carry (Josue, 22 Dec: "$10.0M Credit line · 1.26M GHO borrowed · 44%", its asset page 12.6%).
 */
export function drawCapUsePct(asset: Pick<BorrowableAsset, "totalBorrowedUsd" | "availableUsd" | "utilization">): number {
  const borrowed = Math.max(0, asset.totalBorrowedUsd)
  const line = borrowed + Math.max(0, asset.availableUsd)
  if (!Number.isFinite(line) || line <= 0) return asset.utilization
  return Math.min(100, (borrowed / line) * 100)
}

/** The figure a phone's Borrowable table shows beside each asset (C41). */
type LoanPhoneFigure = "borrows" | "apr" | "available" | "utilization"

const LoanAssetsRow = memo(function LoanAssetsRow({
  asset,
  index,
  phoneFigure,
  onBorrow,
}: {
  asset: BorrowableAsset
  index: number
  phoneFigure: LoanPhoneFigure
  onBorrow: (asset: BorrowableAsset) => void
}) {
  const priceFor = useCanonicalPriceFor()
  const router = useRouter()
  const { compact } = useCurrency()
  const { t } = useTranslation()
  const wallet = useDetailWalletBalances()
  const debt = wallet.debtIn(asset.id) ?? wallet.debtIn(asset.symbol)
  // The rate as an APY, as Loop quotes it, and the green "+X%" under it: what the collateral risk premium adds (hidden
  // at none, Sepolia today), so the base rate and the premium add up to the figure shown.
  const rate = { apyPct: borrowApyPct(asset.borrowApr) }
  // The range across the Spoke's collaterals (`borrowableListPremiumLabel`): no collateral is picked on this list, so
  // one figure would be a premium nobody pays. While the range is not known the line holds its place, empty (B2).
  const premiumLabel = borrowableListPremiumLabel(asset)
  const premium =
    premiumLabel === undefined ? (
      <div
        aria-hidden
        data-testid="risk-premium-pending"
        className={cn(TABLE_CELL_SECONDARY_UNCOLORED, "ml-auto h-[14px] w-[72px] animate-pulse rounded-full bg-muted")}
      />
    ) : premiumLabel ? (
      <div className={cn(TABLE_CELL_SECONDARY_UNCOLORED, "tabular-nums text-success rtl:text-right")} data-testid="risk-premium-label">
        {premiumLabel}
      </div>
    ) : null
  const morph = useMorphSource({
    href: borrowAssetDetailPath(asset.id),
    title: asset.name,
    subtitle: asset.symbol.trim().toLowerCase() === asset.name.trim().toLowerCase() ? undefined : asset.symbol,
    icons: [{ url: asset.visual.iconUrl, label: asset.symbol, textClass: asset.visual.textClass }],
    // T4: the hero's figure (what this Spoke borrowed, the chart's first tab) and its chips as AssetHero derives them
    // (the Spoke's label, the asset's chain), for the detail page's loading shell on a first visit.
    figureUsd: asset.totalBorrowedUsd,
    identity: {
      chainLabel: asset.chain ?? "—",
      venueLabel: heroVenueLabel(asset.contextLabel),
    },
  })
  return (
    <tr
    className={`${TABLE_BODY_ROW} group cursor-pointer transition-colors`}
    onClick={() => router.push(borrowAssetDetailPath(asset.id), { transitionTypes: [NAV_FORWARD] })}
    {...morph.handlers}
    >
    <td
      className={cn(
        TABLE_CELL_PADDING_LEADING,
        TABLE_CELL_INDEX,
        TABLE_PHONE_INDEX_CELL,
        LOAN_TABLE_LAYOUT.cell.index,
        TABLE_ROW_HOVER_BG,
      )}
    >
      {index + 1}
    </td>
    <td className={cn(TABLE_CELL_PADDING, tableStickyCell("body"))}>
      {/* Real anchor on the primary cell: crawlable, copyable, and keyboard-focusable (Enter
          navigates natively). stopPropagation keeps the row's own onClick from double-firing. */}
      <MarketDetailLink
        href={borrowAssetDetailPath(asset.id)}
        onClick={(event) => event.stopPropagation()}
        className="flex min-w-0 rounded-radius-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {/* DS1's asset cell: the 32px icon, the name over the ticker (flipping to the supply on hover). */}
        <AssetCell
          icon={
            <MorphPart morphKey={morph.morphKey} part="icon" on={morph.on}>
              <TokenBubble
                visual={asset.visual}
                size="lg"
                ring={false}
                className={cn("bg-transparent", ASSET_ICON_CLASS)}
                eager={index < 2}
              />
            </MorphPart>
          }
          name={
            <MorphPart morphKey={morph.morphKey} part="title" on={morph.on}>
              <span className="block truncate">{asset.name}</span>
            </MorphPart>
          }
          caption={
            <TickerPriceFlip
              symbol={asset.symbol}
              // This Spoke's draw cap on the Hub (borrowed + still drawable), not a supply: the Hub's is on Earn.
              detail={`${compact(asset.totalBorrowedUsd + asset.availableUsd)} ${t("Draw cap")}`}
            />
          }
          captionClassName="tabular-nums"
          // DS1: a long name wraps rather than ending in an ellipsis.
          wrap
        />
      </MarketDetailLink>
    </td>
    {wallet.connected ? (
      <td className={cn(TABLE_CELL_PADDING, LOAN_TABLE_LAYOUT.cell.wallet, TABLE_ROW_HOVER_BG)}>
        <TableWalletBalanceCell wallet={wallet} symbol={asset.symbol} />
      </td>
    ) : null}
    {/* The borrow APY; a phone shows the one figure its header's menu picks instead (C41, Josue 7 Dec 2026). */}
    <td className={cn(TABLE_CELL_PADDING, TABLE_CELL_NUMERIC, TABLE_PHONE_FIGURE_CELL, TABLE_ROW_HOVER_BG)}>
      <PhoneFigureCell
        phone={
          phoneFigure === "utilization" ? (
            <CapacityFilled value={drawCapUsePct(asset)} metricLabel={t("Utilization")} size="sm" />
          ) : phoneFigure === "apr" ? (
            <>
              {`${fixedDigits(rate.apyPct, 2)}%`}
              {premium}
            </>
          ) : phoneFigure === "available" ? (
            compact(asset.availableUsd)
          ) : (
            compact(asset.totalBorrowedUsd)
          )
        }
        desktop={
          <>
            {`${fixedDigits(rate.apyPct, 2)}%`}
            {premium}
          </>
        }
      />
    </td>
    <td className={cn(TABLE_CELL_PADDING, LOAN_TABLE_LAYOUT.cell.borrows, TABLE_ROW_HOVER_BG)}>
      <div className={TABLE_CELL_NUMERIC}>
        {formatTokenQuantity(asset.totalBorrowedUsd / (priceFor(asset.symbol) ?? Number.NaN), asset.symbol)}
      </div>
      <div className={cn(TABLE_CELL_SECONDARY, "tabular-nums")}>{compact(asset.totalBorrowedUsd)}</div>
    </td>
    <td className={cn(TABLE_CELL_PADDING, LOAN_TABLE_LAYOUT.cell.utilization, TABLE_ROW_HOVER_BG)}>
      <CapacityFilled value={drawCapUsePct(asset)} metricLabel={t("Utilization")} />
    </td>
    <td className={cn(TABLE_CELL_PADDING, LOAN_TABLE_LAYOUT.cell.available, TABLE_ROW_HOVER_BG)}>
      <div className={TABLE_CELL_NUMERIC}>
        {formatTokenQuantity(asset.availableUsd / (priceFor(asset.symbol) ?? Number.NaN), asset.symbol)}
      </div>
      <div className={cn(TABLE_CELL_SECONDARY, "tabular-nums")}>{compact(asset.availableUsd)}</div>
    </td>
    <td className={cn(TABLE_CELL_PADDING_TRAILING, "text-right", LOAN_TABLE_LAYOUT.cell.action, TABLE_ROW_HOVER_RIGHT)}>
      <HoverActionGroup className="gap-2">
      <Button
        type="button"
        size="table"
        variant="table-primary"
        className={TABLE_ACTION_BUTTON}
        onClick={(event) => {
          event.stopPropagation()
          onBorrow(asset)
        }}
      >
        <RowActionContent label={t("Borrow")} action="borrow" />
      </Button>
      <RowMoreMenu
        label={t("More actions")}
        product="borrow"
        items={[
          {
            label: t("Repay"),
            icon: "repay",
            href: debt ? repayDebtHref(debt, "/borrow") : actionPagePath("borrow", "repay", { asset: asset.id, return: "/borrow" }),
          },
          { label: t("View details"), icon: "view", href: borrowAssetDetailPath(asset.id), group: "navigate" },
          ...(swapFromHref(asset.symbol, "/borrow") ? [{ label: `${t("Swap")} ${asset.symbol}`, icon: "swap", group: "navigate" as const, href: swapFromHref(asset.symbol, "/borrow")! }] : []),
        ]}
      />

      </HoverActionGroup>
    </td>
    </tr>
  )
})

/**
 * The Borrowable table's columns (M1): the full table from xl, and below it only what fits whole. Phones keep the
 * asset and the borrow APY, with what is still available under it; sm adds Available, md the Borrow action, lg Total
 * borrows and Utilization, xl the # column. A phone reaches Borrow on the asset's page, which the row opens.
 */
const LOAN_LAYOUTS = fittedTableLayouts(
  {
    index: { kind: "index", phonePx: 28 },
    asset: { kind: "identityMarket", contentPx: 191 },
    wallet: { kind: "metric", from: "xl", contentPx: 116 },
    apr: { kind: "rate", phonePx: 116, contentPx: 109 },
    borrows: { kind: "amount", from: "lg", contentPx: 133 },
    utilization: { kind: "ring", from: "lg", contentPx: 104 },
    available: { kind: "amount", from: "sm", contentPx: 136 },
    action: { kind: "actionMore", from: "md" },
  },
  // Wallet balance shows only to a connected wallet; a guest's table shares its room among the rest.
  "wallet",
)
export const LOAN_TABLE_LAYOUT = LOAN_LAYOUTS.full

function LoanAssetsSection({
  assets,
  onBorrow,
  embedded = false,
}: {
  assets: BorrowableAsset[]
  onBorrow: (asset: BorrowableAsset) => void
  embedded?: boolean
}) {
  const [sortKey, setSortKey] = useState<"asset" | "apy" | "borrows" | "capacityFilled" | "liquidity">("asset")
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("asc")
  const { t } = useTranslation()
  const [phoneFigure, setPhoneFigure] = useState<LoanPhoneFigure>("borrows")
  const connected = useWalletConnected()
  const phoneFigures = [
    { id: "borrows", label: t("Total Borrows") },
    { id: "apr", label: t("Borrow APY") },
    { id: "available", label: t("Available") },
    { id: "utilization", label: t("Utilization") },
  ] as const

  const toggleSort = (nextKey: typeof sortKey) => {
    if (sortKey === nextKey) {
      setSortDirection((current) => (current === "asc" ? "desc" : "asc"))
      return
    }

    setSortKey(nextKey)
    setSortDirection(nextKey === "asset" ? "asc" : "desc")
  }

  const sortedAssets = useMemo(() => {
    const direction = sortDirection === "asc" ? 1 : -1

    return [...assets].sort((a, b) => {
      switch (sortKey) {
        case "apy":
          return (a.borrowApr - b.borrowApr) * direction
        case "borrows":
          return (a.totalBorrowedUsd - b.totalBorrowedUsd) * direction
        case "capacityFilled":
          return (drawCapUsePct(a) - drawCapUsePct(b)) * direction
        case "liquidity":
          return (a.availableUsd - b.availableUsd) * direction
        case "asset":
        default:
          return a.name.localeCompare(b.name) * direction
      }
    })
  }, [assets, sortDirection, sortKey])

  const sortHeader = (key: typeof sortKey, label: string, hint?: string, wrap?: boolean) => (
    <SortHeaderButton
      label={label}
      hint={hint}
      active={sortKey === key}
      direction={sortDirection}
      onClick={() => toggleSort(key)}
      wrap={wrap}
    />
  )

  const table = (
    <ScrollableTable layout={connected ? LOAN_LAYOUTS.full : LOAN_LAYOUTS.without}>
      <thead>
        <tr className={TABLE_HEADER_ROW}>
          <th className={cn(TABLE_HEADER_CELL, "pl-6 pr-3", TABLE_PHONE_INDEX_CELL, LOAN_TABLE_LAYOUT.header.index)}>#</th>
          <th
            className={cn(TABLE_HEADER_CELL, "px-4", tableStickyCell("header"), LOAN_TABLE_LAYOUT.header.asset)}
            aria-sort={tableAriaSort(sortKey === "asset", sortDirection)}
          >
            {sortHeader("asset", t("Asset"), t("The token you can borrow against your collateral."))}
          </th>
          {connected ? (
            <th className={cn(TABLE_HEADER_CELL, "px-4", LOAN_TABLE_LAYOUT.header.wallet)}>
              {t("Wallet balance")}
            </th>
          ) : null}
          <th
            className={cn(TABLE_HEADER_CELL, "px-4", TABLE_PHONE_FIGURE_CELL, LOAN_TABLE_LAYOUT.header.apr)}
            aria-sort={tableAriaSort(sortKey === "apy", sortDirection)}
          >
            {/* Phones: a menu picking the one figure every row shows (C41); Total Borrows first. */}
            <PhoneFigureMenu
              options={phoneFigures}
              value={phoneFigure}
              onChange={setPhoneFigure}
              desktop={sortHeader(
                "apy",
                t("APY"),
                t("Annual interest rate you pay on borrowed funds. It moves with utilization."),
                true,
              )}
            />
          </th>
          <th
            className={cn(TABLE_HEADER_CELL, "px-4", LOAN_TABLE_LAYOUT.header.borrows)}
            aria-sort={tableAriaSort(sortKey === "borrows", sortDirection)}
          >
            {sortHeader(
              "borrows",
              t("Total Borrows"),
              t("Total amount currently borrowed from this market by all users."),
            )}
          </th>
          <th
            className={cn(TABLE_HEADER_CELL, "px-4", LOAN_TABLE_LAYOUT.header.utilization)}
            aria-sort={tableAriaSort(sortKey === "capacityFilled", sortDirection)}
          >
            {sortHeader(
              "capacityFilled",
              t("Utilization"),
              t("Share of this Spoke's draw cap it has borrowed. Rates follow the Hub's utilization, on the Earn page."),
            )}
          </th>
          <th
            className={cn(TABLE_HEADER_CELL, "px-4", LOAN_TABLE_LAYOUT.header.available)}
            aria-sort={tableAriaSort(sortKey === "liquidity", sortDirection)}
          >
            {sortHeader(
              "liquidity",
              t("Available"),
              t("What this Spoke can still draw from the Hub. Every Spoke draws on the same Hub liquidity, so these do not add up."),
            )}
          </th>
          <th className={cn(TABLE_HEADER_CELL, "px-4 pr-5 text-right", LOAN_TABLE_LAYOUT.header.action)}>
            <span className="sr-only">{t("Quick actions")}</span>
          </th>
        </tr>
      </thead>

      <tbody key={`loan-${sortKey}-${sortDirection}-${sortedAssets.length}`}>
        {sortedAssets.map((asset, index) => (
          <LoanAssetsRow key={asset.id} asset={asset} index={index} phoneFigure={phoneFigure} onBorrow={onBorrow} />
        ))}
      </tbody>
    </ScrollableTable>
  )

  if (embedded) {
    return table
  }

  return (
    <section className="space-y-5">
      <DesktopTableSurface>{table}</DesktopTableSurface>
    </section>
  )
}
