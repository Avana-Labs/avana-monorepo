"use client"

import { useQuery } from "convex/react"
import { useMemo } from "react"
import { api } from "@/convex/_generated/api"
import { useAmountDisplayPreferences } from "@/app/components/display-preferences"
import { DesktopTableSurface, ScrollableTable } from "@/app/components/market-table-primitives"
import { TokenIcon } from "@/app/components/token-icon"
import {
  WALLET_TOKENS_LAYOUT,
  ValueWithPnl,
  WalletMetricHeader,
  formatMemberSince,
  lpPairVisuals,
  sumWalletPnl,
  supportRequestHref,
} from "@/app/dashboard/dashboard-wallet-tab"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { useBorrowSessionContextOptional } from "@/app/lib/avana-session/avana-sessions-context"
import { formatLtvPct } from "@/app/lib/borrow-market-rows"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"
import { useCurrency } from "@/app/lib/currency/use-currency"
import type { CollateralMarketDoc } from "@/app/lib/detail-page/collateral-bands"
import { fillFeeRate } from "@/app/lib/fees/front-end-fee"
import { formatPercent, formatTokenAmount } from "@/app/lib/format"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { translateLoopRangeLabel } from "@/app/lib/loop-system/market-labels"
import { isSandboxPage, useNetworkModeUndeployed } from "@/app/lib/network-mode/client"
import { readablePoolName } from "@/app/lib/pool-names"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { sandboxUmbrellaStakeRows } from "@/app/lib/sandbox-mode/umbrella-stake-rows"
import type { UserAssetBalance } from "@/app/lib/swap-system/contracts"
import {
  refreshWalletBalances,
  useConvexClaimBasis,
  useConvexProductWalletBalances,
  useConvexWalletOnboardingSummary,
} from "@/app/lib/swap-system/use-convex-wallet-balances"
import {
  buildDashboardWalletBalanceRows,
  selectDashboardWalletValueRows,
  type DashboardWalletBalanceRow,
} from "@/app/lib/swap-system/wallet-balances"
import { formatTokenDisplaySymbol } from "@/app/lib/token-icons"
import {
  TABLE_DASHBOARD_INDEX_PADDING,
  TABLE_ROW_HOVER_BG,
  TABLE_ROW_HOVER_RIGHT,
  tableStickyCell,
} from "@/app/lib/ui/table-row-hover"
import { HoverFlip } from "@/app/lib/ui/token-ticker-price-label"
import {
  TABLE_CAPTION_CLASS,
  TABLE_CELL_CLASS,
  TABLE_CELL_INDEX_CLASS,
  TABLE_CELL_NUMERIC_CLASS,
  TABLE_CELL_PADDING_CLASS,
  TABLE_CELL_PADDING_TRAILING_CLASS,
  TABLE_HEADER_CELL_CLASS,
  TABLE_HEADER_ROW_CLASS,
  TABLE_ROW_CLASS,
} from "@/app/lib/ui/type-scale"
import { umbrellaTabPath } from "@/app/lib/umbrella/tab-param"
import { cn } from "@/lib/utils"
import { useOptionalAvanaSessions as useOptionalSandboxSessions } from "@sandbox/app/lib/avana-session/avana-sessions-context"
import { ListHeading, ListRow, ListSurface, PairIcon, RowLinkAction, TAB_STATS_GRID_CLASS, TabStat } from "../list-primitives"
import {
  AccountAction,
  FULL_TABLE_ONLY,
  NARROW_ASSET_HEADER,
  PHONE_SUB_LINE,
  columnCellClass,
  columnHeaderClass,
  narrowTableClass,
  type ColumnShowFrom,
} from "./account-table"
import { EmptyList } from "./earn-tab"
import { ListTabLoading } from "./tab-loading"
import {
  livePriceByAssetId,
  recordedUnitBasis,
  walletPoolFacts,
  walletTabFigures,
  type WalletPoolFacts,
} from "./wallet-tab-model"

const RETURN_HREF = "/portfolio-2?tab=wallet"
const MASK = "••••"
const DASH = "—"
const NO_BANDS: readonly CollateralMarketDoc[] = []
/** The value over its P/L in the compact scale: 13px over 12px, the value's 15px from md up overridden too. */
const WALLET_VALUE_CLASS = "text-[13px] leading-[18px] md:text-[13px]"
/** A phone shows the amount under the value instead of the P/L (M1). */
const WALLET_PNL_CLASS = "mt-0 text-[12px] leading-4 max-sm:hidden"
/**
 * Where the token table's value columns show (M1): a phone keeps the value, with the amount under it; Balance joins it
 * from sm. Below xl the # and Swap columns give way, and Swap sits under the value.
 */
const TOKEN_COLUMNS: readonly ColumnShowFrom[] = ["sm", "phone"]

/** The listed band markets (`collateralMarkets.list`), read only while the wallet holds an LP to describe. */
function useBandMarkets(needed: boolean): readonly CollateralMarketDoc[] {
  // `hasConvexClient` is a build-time constant, so every render takes the same branch.
  if (!hasConvexClient) return NO_BANDS
  return useListedBandMarkets(needed)
}

function useListedBandMarkets(needed: boolean): readonly CollateralMarketDoc[] {
  const docs = useQuery(api.collateralMarkets.list, needed ? {} : "skip")
  return (docs as unknown as CollateralMarketDoc[] | undefined) ?? NO_BANDS
}

/**
 * Portfolio 2's Wallet tab: four stats, the wallet's tokens, then its unpledged LPs. It reads the same balances, P/L
 * basis and membership as the current Portfolio's Wallet tab; `balances`, when given, replaces the live read.
 */
export function WalletTab({ walletId, balances }: { walletId: string; balances?: UserAssetBalance[] }) {
  const { t, language } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const { summary } = useCurrency()
  const borrowSession = useBorrowSessionContextOptional()
  const live = balances === undefined ? walletId : null
  const liveBalances = useConvexProductWalletBalances(live)
  const effectiveBalances = balances ?? liveBalances ?? undefined
  const claimBasis = useConvexClaimBasis(live)
  // Sandbox: the engine records each token's value when it enters the wallet, so the P/L has a real basis there. A
  // chain has no per-wallet basis yet (`useConvexClaimBasis`), so its P/L stays a dash rather than an invented figure.
  // A recorded price far from the token's live one is a recording error and is left out of the basis.
  const sandbox = isSandboxPage()
  const priceFor = useCanonicalPriceFor()
  const recordedBasis = useMemo(
    () => (sandbox ? recordedUnitBasis(effectiveBalances, livePriceByAssetId(priceFor)) : undefined),
    [effectiveBalances, sandbox, priceFor],
  )
  const basisFor = (assetId: string) =>
    recordedBasis?.[assetId.toLowerCase()] ?? claimBasis?.[assetId.toLowerCase()]
  const rows = selectDashboardWalletValueRows(
    buildDashboardWalletBalanceRows({ walletId, balances: effectiveBalances, priceFor }),
  )
  // Sandbox: the wallet's Umbrella stake tokens sit with its other tokens, as on the current Portfolio.
  const sandboxUmbrella = (
    useOptionalSandboxSessions() as { umbrella?: Parameters<typeof sandboxUmbrellaStakeRows>[0] } | null | undefined
  )?.umbrella
  const tokens = [...rows.filter((row) => !row.isLpToken), ...sandboxUmbrellaStakeRows(sandboxUmbrella, priceFor)]
  // Pledged LPs are left out by `selectDashboardWalletValueRows`: they are on the Borrow tab.
  const pools = rows.filter((row) => row.isLpToken)
  const bands = useBandMarkets(pools.length > 0)
  const onboarding = useConvexWalletOnboardingSummary(live)
  const undeployed = useNetworkModeUndeployed()
  if (walletId && effectiveBalances === undefined && !undeployed)
    return (
      <ListTabLoading
        stats={["Wallet balance", "Unrealized P/L", "Fee discount", "Member since"]}
        heading="Tokens"
        onRetry={refreshWalletBalances}
      />
    )

  const m = (value: string) => (showDollarAmounts ? value : MASK)
  const figures = walletTabFigures(tokens, pools)
  const walletPnl = sumWalletPnl(rows, basisFor)
  // A hidden P/L stays neutral: its color would give its sign away.
  const pnlTone =
    !showDollarAmounts || !walletPnl || walletPnl.pnlUsd === 0
      ? "default"
      : walletPnl.pnlUsd > 0
        ? "positive"
        : "negative"
  const pnlSign = walletPnl && walletPnl.pnlUsd > 0 ? "+" : walletPnl && walletPnl.pnlUsd < 0 ? "-" : ""
  const discountBps = typeof onboarding?.discountBps === "number" ? onboarding.discountBps : null
  const memberSince = typeof onboarding?.sinceMs === "number" ? formatMemberSince(onboarding.sinceMs) : null
  const tokenCount =
    tokens.length === 1 ? t("1 asset") : t("{count} assets").replace("{count}", String(tokens.length))

  return (
    <section className="space-y-8" aria-label={t("Wallet balances")} data-testid="portfolio2-wallet-tab">
      {/* Every stat shows, so the row keeps its four columns; one with no figure yet reads as a dash. */}
      <div className={TAB_STATS_GRID_CLASS}>
        <TabStat label={t("Wallet balance")} value={m(summary(figures.balanceUsd))} />
        <TabStat
          label={t("Unrealized P/L")}
          value={walletPnl ? m(`${pnlSign}${summary(Math.abs(walletPnl.pnlUsd))}`) : DASH}
          tone={pnlTone}
        />
        <TabStat
          label={t("Fee discount")}
          value={discountBps != null ? fillFeeRate(t("{bps} bps off"), discountBps, language) : DASH}
        />
        <TabStat label={t("Member since")} value={memberSince ?? DASH} />
      </div>

      <section>
        <ListHeading title={t("Tokens")} note={`${tokenCount} · ${m(summary(figures.tokensUsd))}`} />
        {tokens.length === 0 ? (
          <EmptyList text={t("No wallet balances found.")} />
        ) : (
          <TokensTable rows={tokens} basisFor={basisFor} />
        )}
      </section>

      <section>
        <ListHeading
          title={t("Pools")}
          note={t("Unpledged LP · {value}").replace("{value}", m(summary(figures.poolsUsd)))}
        />
        {pools.length === 0 ? (
          <EmptyList text={t("No LP positions in this wallet.")} />
        ) : (
          <ListSurface>
            {pools.map((row) => (
              <PoolRow
                key={row.id}
                row={row}
                facts={walletPoolFacts(row, { markets: borrowSession?.state.markets, bands })}
              />
            ))}
          </ListSurface>
        )}
      </section>
    </section>
  )
}

/** An Umbrella stake token: it cannot be swapped, only unstaked on Umbrella. */
function isStakeRow(row: DashboardWalletBalanceRow) {
  return row.sourceLabel === "Umbrella"
}

/**
 * A token row's action: Swap with the token chosen, or, for a stake token, which cannot be swapped, the Umbrella page's
 * Unstake tab. The full table draws it as a button in the account tables' compact style (P28); below xl it is a text
 * link under the value, as the Pools rows' (M1).
 */
function TokenRowAction({ row, asLink = false }: { row: DashboardWalletBalanceRow; asLink?: boolean }) {
  const { t } = useTranslation()
  const stake = isStakeRow(row)
  const href = stake ? umbrellaTabPath("unstake") : `/swap?from=${encodeURIComponent(row.assetId)}`
  const label = stake ? t("Unstake") : t("Swap")
  if (asLink) return <RowLinkAction href={href} label={label} />
  return (
    <div className="flex justify-end">
      <AccountAction href={href} icon={stake ? "unstake" : "swap"} label={label} />
    </div>
  )
}

/** The ticker a token row leads with. An Umbrella stake row carries its staked asset's symbol for the icon. */
function rowTicker(row: DashboardWalletBalanceRow) {
  const ticker = formatTokenDisplaySymbol(row.symbol)
  return row.sourceLabel === "Umbrella" ? `stk${ticker}` : ticker
}

/**
 * The wallet's tokens in the current Portfolio's table at the page's compact scale (P28): ticker over name, balance,
 * value over P/L, then Swap.
 */
function TokensTable({
  rows,
  basisFor,
}: {
  rows: readonly DashboardWalletBalanceRow[]
  basisFor: (assetId: string) => number | undefined
}) {
  const { t } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const { exact, price } = useCurrency()
  const m = (value: string) => (showDollarAmounts ? value : MASK)
  return (
    <DesktopTableSurface className="!rounded-none">
      <ScrollableTable layout={WALLET_TOKENS_LAYOUT} className={narrowTableClass(TOKEN_COLUMNS, { indexed: true })}>
        <thead>
          <tr className={TABLE_HEADER_ROW_CLASS}>
            <th className={cn(TABLE_HEADER_CELL_CLASS, TABLE_DASHBOARD_INDEX_PADDING, FULL_TABLE_ONLY)}>#</th>
            <th className={cn(TABLE_HEADER_CELL_CLASS, "px-4", NARROW_ASSET_HEADER, tableStickyCell("header"))}>
              <WalletMetricHeader label={t("Asset")} help={t("A token held directly in your connected wallet.")} />
            </th>
            <th className={cn(TABLE_HEADER_CELL_CLASS, "px-4", columnHeaderClass(TOKEN_COLUMNS, 0))}>
              <WalletMetricHeader label={t("Balance")} help={t("The amount of this token in your wallet.")} />
            </th>
            <th className={cn(TABLE_HEADER_CELL_CLASS, "px-4", columnHeaderClass(TOKEN_COLUMNS, 1))}>
              <WalletMetricHeader label={t("Value")} help={t("The token balance valued at its live price.")} />
            </th>
            <th className={cn(TABLE_HEADER_CELL_CLASS, "px-4 pr-5 text-right", FULL_TABLE_ONLY)}>
              <span className="sr-only">{t("Swap")}</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border dark:divide-white/6">
          {rows.map((row, index) => {
            const unitPrice = row.valueUsd > 0 && row.amount > 0 ? m(price(row.valueUsd / row.amount)) : undefined
            return (
              <tr key={row.id} className={cn(TABLE_ROW_CLASS, "group")} data-testid="portfolio2-wallet-token">
                <td
                  className={cn(
                    TABLE_DASHBOARD_INDEX_PADDING,
                    TABLE_CELL_INDEX_CLASS,
                    FULL_TABLE_ONLY,
                    TABLE_ROW_HOVER_BG,
                  )}
                >
                  {index + 1}
                </td>
                <td className={cn(TABLE_CELL_PADDING_CLASS, tableStickyCell("body"))}>
                  <div className="flex min-w-0 items-center gap-3">
                    <TokenIcon symbol={row.symbol} size="md" />
                    <div className="min-w-0">
                      <div className={cn("truncate", TABLE_CELL_CLASS)}>{rowTicker(row)}</div>
                      {/* The name, turning to the unit price while the row is hovered, as the ticker does today. */}
                      <div className={cn(TABLE_CAPTION_CLASS, "truncate")} title={row.name}>
                        {unitPrice ? <HoverFlip front={row.name} back={unitPrice} touch={row.name} /> : row.name}
                      </div>
                    </div>
                  </div>
                </td>
                <td
                  className={cn(
                    TABLE_CELL_PADDING_CLASS,
                    TABLE_CELL_NUMERIC_CLASS,
                    TABLE_ROW_HOVER_BG,
                    columnCellClass(TOKEN_COLUMNS[0]),
                  )}
                >
                  {m(formatTokenAmount(row.amount))}
                </td>
                <td className={cn(TABLE_CELL_PADDING_CLASS, TABLE_ROW_HOVER_BG, columnCellClass(TOKEN_COLUMNS[1]))}>
                  {row.priceUnavailable ? (
                    // A failed or zero feed: the token's value is unknown, never "$0.00".
                    <span className={cn(TABLE_CELL_NUMERIC_CLASS, "text-muted-foreground")}>{t("Price unavailable")}</span>
                  ) : (
                    <ValueWithPnl
                      row={row}
                      priceUsdAtClaim={basisFor(row.assetId)}
                      exact={exact}
                      showBalance={showDollarAmounts}
                      valueClassName={WALLET_VALUE_CLASS}
                      pnlClassName={WALLET_PNL_CLASS}
                      className="max-sm:items-end"
                    />
                  )}
                  {/* A phone's second figure: the amount, with its ticker (M1). */}
                  <div className={PHONE_SUB_LINE}>{m(`${formatTokenAmount(row.amount)} ${rowTicker(row)}`)}</div>
                  <div className="mt-0.5 xl:hidden">
                    <TokenRowAction row={row} asLink />
                  </div>
                </td>
                <td className={cn(TABLE_CELL_PADDING_TRAILING_CLASS, "text-right", TABLE_ROW_HOVER_RIGHT, FULL_TABLE_ONLY)}>
                  <TokenRowAction row={row} />
                </td>
              </tr>
            )
          })}
        </tbody>
      </ScrollableTable>
    </DesktopTableSurface>
  )
}

/** One unpledged LP: venue · range · LTV · risk premium, its value over its range status, then Pledge. */
function PoolRow({ row, facts }: { row: DashboardWalletBalanceRow; facts: WalletPoolFacts }) {
  const { t } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const { exact } = useCurrency()
  const m = (value: string) => (showDollarAmounts ? value : MASK)
  const name = readablePoolName(row.name)
  const title = /\bLP$/i.test(name) ? name : `${name} LP`
  const visuals = lpPairVisuals({ ...row, name })
  const icon = visuals ? <PairIcon visuals={visuals} /> : <TokenIcon symbol={row.symbol} size="md" />

  // An LP NFT no Avana market accepts cannot be pledged: it says so and links to a support request for its pool.
  if (row.unsupportedLp) {
    return (
      <ListRow
        icon={icon}
        title={title}
        subtitle={[facts.venue, t("Not supported yet")].filter(Boolean).join(" · ")}
        action={<RowLinkAction href={supportRequestHref(row)} label={t("Request support")} />}
      />
    )
  }

  const subtitle = [
    facts.venue,
    facts.range ? translateLoopRangeLabel(t, facts.range) : null,
    // Masked with the amounts, as the current Portfolio's LTV and risk premium cells are.
    facts.ltvPct != null ? `${t("LTV")} ${m(formatLtvPct(facts.ltvPct))}` : null,
    facts.riskPremiumBps != null ? `${t("Risk premium")} ${m(formatPercent(facts.riskPremiumBps / 100))}` : null,
  ]
    .filter(Boolean)
    .join(" · ")
  const status = facts.inRange === true ? t("In range") : facts.inRange === false ? t("Out of range") : undefined
  return (
    <ListRow
      icon={icon}
      title={title}
      subtitle={subtitle}
      // A failed or zero feed: the LP's value is unknown, never "$0.00".
      figure={row.priceUnavailable ? t("Price unavailable") : m(exact(row.valueUsd))}
      caption={status}
      action={
        <RowLinkAction
          href={actionPagePath("borrow", "supply", { market: facts.marketId, return: RETURN_HREF })}
          label={t("Pledge")}
        />
      }
    />
  )
}
