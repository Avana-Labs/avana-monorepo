"use client"

import { useMemo } from "react"
import { api } from "@/convex/_generated/api"
import { useAmountDisplayPreferences } from "@/app/components/display-preferences"
import { TokenIcon } from "@/app/components/token-icon"
import {
  ValueWithPnl,
  WalletMetricHeader,
  formatMemberSince,
  lpPairVisuals,
  pnlDirection,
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
import { useTransactAccess } from "@/app/lib/transact-access"
import { isSandboxPage, useNetworkModeUndeployed } from "@/app/lib/network-mode/client"
import { readablePoolName } from "@/app/lib/pool-names"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { umbrellaStakeWalletRow } from "@/app/lib/sandbox-mode/umbrella-stake-rows"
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
import { heroVenueLabel } from "@/app/components/hero-contract-line"
import { HoverFlip } from "@/app/lib/ui/token-ticker-price-label"
import { TABLE_CELL_NUMERIC_CLASS } from "@/app/lib/ui/type-scale"
import { umbrellaTabPath } from "@/app/lib/umbrella/tab-param"
import { useUmbrellaStakes } from "@/app/lib/umbrella/use-umbrella-stakes"
import { cn } from "@/lib/utils"
import { ListHeading, PairIcon, TAB_STATS_GRID_CLASS, TabStat } from "../list-primitives"
import {
  AccountAction,
  AccountFigure,
  AccountTable,
  AccountTableRow,
  type AccountTableColumn,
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
import { useFastQuery } from "@/app/lib/convex/use-fast-query"

const RETURN_HREF = "/portfolio?tab=wallet"
const MASK = "••••"
const DASH = "—"
const NO_BANDS: readonly CollateralMarketDoc[] = []
/** The value over its P/L at the shared table size (DS1): 15px over 13px. */
const WALLET_VALUE_CLASS = "text-[15px] md:text-[15px]"
/** A phone shows the value alone, its balance a pick away in the header's menu (C49); the P/L from sm. */
const WALLET_PNL_CLASS = "mt-0 text-[13px] max-sm:hidden"

/**
 * The token table's value columns, which its loading frame draws too (M1). A phone shows the value first, its header's
 * menu switching to the balance (C49); Balance joins it from sm. From sm to xl the # and below xl the Swap column give
 * way, and the row's tap opens its Swap (or Unstake).
 */
function tokenColumns(t: (key: string) => string): AccountTableColumn[] {
  return [
    {
      id: "balance",
      label: <WalletMetricHeader label={t("Balance")} help={t("The amount of this token in your wallet.")} />,
      kind: "metric",
      showFrom: "sm",
      menuLabel: t("Balance"),
    },
    {
      id: "value",
      label: <WalletMetricHeader label={t("Value")} help={t("The token balance valued at its live price.")} />,
      kind: "metricWide",
      showFrom: "phone",
      menuLabel: t("Value"),
    },
  ]
}

/**
 * The pool table's value columns: from sm the LP's LTV and risk premium, and at every width its value over its range
 * status. Below xl the Pledge column gives way, and the row's tap opens Pledge.
 */
function poolColumns(t: (key: string) => string): AccountTableColumn[] {
  return [
    { id: "ltv", label: t("LTV"), kind: "compact", showFrom: "sm" },
    { id: "premium", label: t("Risk premium"), kind: "compact", showFrom: "sm" },
    { id: "value", label: t("Value"), kind: "metric", showFrom: "phone" },
  ]
}

/** The listed band markets (`collateralMarkets.list`), read only while the wallet holds an LP to describe. */
function useBandMarkets(needed: boolean): readonly CollateralMarketDoc[] {
  // `hasConvexClient` is a build-time constant, so every render takes the same branch.
  if (!hasConvexClient) return NO_BANDS
  return useListedBandMarkets(needed)
}

function useListedBandMarkets(needed: boolean): readonly CollateralMarketDoc[] {
  const docs = useFastQuery(api.collateralMarkets.listLite, needed ? {} : "skip")
  return (docs as unknown as CollateralMarketDoc[] | undefined) ?? NO_BANDS
}

/**
 * Portfolio 2's Wallet tab: four stats, the wallet's tokens, then its unpledged LPs. It reads the same balances, P/L
 * basis and membership as the current Portfolio's Wallet tab; `balances`, when given, replaces the live read.
 */
export function WalletTab({ walletId, balances }: { walletId: string; balances?: UserAssetBalance[] }) {
  const { t, language } = useTranslation()
  // Signed out: no dash, the figure reads None.
  const guest = useTransactAccess() === "guest"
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
  // The wallet's Umbrella stake tokens sit with its other tokens, in Sandbox and on a chain (check 105). A token row
  // the wallet read already lists under the stake's id is not repeated.
  const stakes = useUmbrellaStakes()
  const stakeRows = stakes.rows
    .filter((stake) => stake.amount > 0)
    .map((stake) => umbrellaStakeWalletRow({ ...stake, id: sandbox ? stake.id : `umbrella-stake:${stake.id}` }))
    .filter((stake) => !rows.some((row) => row.assetId.toLowerCase() === stake.assetId))
  const tokens = [...rows.filter((row) => !row.isLpToken), ...stakeRows]
  // Pledged LPs are left out by `selectDashboardWalletValueRows`: they are on the Borrow tab.
  const pools = rows.filter((row) => row.isLpToken)
  const bands = useBandMarkets(pools.length > 0)
  const onboarding = useConvexWalletOnboardingSummary(live)
  const undeployed = useNetworkModeUndeployed()
  if (walletId && effectiveBalances === undefined && !undeployed) {
    // The placeholder draws the stats the loaded tab will: no P/L slot where the wallet has no cost basis (a chain
    // wallet with no recorded claim basis), so the row does not lose a figure when the balances land.
    const expectsPnl = sandbox || (claimBasis != null && Object.keys(claimBasis).length > 0)
    return (
      <ListTabLoading
        stats={["Wallet balance", ...(expectsPnl ? ["Unrealized P/L"] : []), "Fee discount", "Member since"]}
        heading="Tokens"
        columns={tokenColumns(t)}
        onRetry={refreshWalletBalances}
      />
    )
  }

  const m = (value: string) => (showDollarAmounts ? value : MASK)
  const figures = walletTabFigures(tokens, pools)
  const walletPnl = sumWalletPnl(rows, basisFor)
  // Its sign as shown: a figure that rounds to "$0.00" is neutral, never "-$0.00" in red (pnlDirection).
  const pnlDir = walletPnl ? pnlDirection(walletPnl.pnlUsd, summary) : 0
  // A hidden P/L stays neutral: its color would give its sign away.
  const pnlTone = !showDollarAmounts || pnlDir === 0 ? "default" : pnlDir > 0 ? "positive" : "negative"
  const pnlSign = pnlDir > 0 ? "+" : pnlDir < 0 ? "-" : ""
  const discountBps = typeof onboarding?.discountBps === "number" ? onboarding.discountBps : null
  const memberSince = typeof onboarding?.sinceMs === "number" ? formatMemberSince(onboarding.sinceMs) : null
  const tokenCount =
    tokens.length === 1 ? t("1 asset") : t("{count} assets").replace("{count}", String(tokens.length))

  return (
    <section className="space-y-8" aria-label={t("Wallet balances")} data-testid="portfolio2-wallet-tab">
      {/* A wallet with no recorded cost basis has no P/L to show: the stat is left out, never "$0.00" or a bare dash.
          One with no discount reads "None" (Josue, 17 Dec). */}
      <div className={TAB_STATS_GRID_CLASS}>
        <TabStat label={t("Wallet balance")} value={m(summary(figures.balanceUsd))} />
        {walletPnl ? (
          <TabStat
            label={t("Unrealized P/L")}
            value={m(`${pnlSign}${summary(pnlDir === 0 ? 0 : Math.abs(walletPnl.pnlUsd))}`)}
            tone={pnlTone}
          />
        ) : null}
        <TabStat
          label={t("Fee discount")}
          value={discountBps ? fillFeeRate(t("{bps} bps off"), discountBps, language) : t("None")}
        />
        <TabStat label={t("Member since")} value={memberSince ?? (guest ? t("None") : DASH)} />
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
          <AccountTable columns={poolColumns(t)} assetLabel={t("Pool")}>
            {pools.map((row, index) => (
              <PoolRow
                key={row.id}
                index={index}
                row={row}
                facts={walletPoolFacts(row, { markets: borrowSession?.state.markets, bands })}
              />
            ))}
          </AccountTable>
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
 * Unstake tab.
 */
function tokenRowAction(row: DashboardWalletBalanceRow, t: (key: string) => string) {
  const stake = isStakeRow(row)
  return {
    href: stake ? umbrellaTabPath("unstake", row.symbol) : `/swap?from=${encodeURIComponent(row.assetId)}`,
    label: stake ? t("Unstake") : t("Swap"),
    icon: stake ? "unstake" : "swap",
  }
}

/** The ticker a token row leads with. An Umbrella stake row carries its staked asset's symbol for the icon. */
function rowTicker(row: DashboardWalletBalanceRow) {
  const ticker = formatTokenDisplaySymbol(row.symbol)
  return row.sourceLabel === "Umbrella" ? `stk${ticker}` : ticker
}

/**
 * The wallet's tokens in the Portfolio's one table (P32): #, ticker over name, balance, value over P/L, then Swap.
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
    <AccountTable
      columns={tokenColumns(t)}
      assetLabel={<WalletMetricHeader label={t("Asset")} help={t("A token held directly in your connected wallet.")} />}
      actionLabel={t("Swap")}
    >
      {rows.map((row, index) => {
        const unitPrice = row.valueUsd > 0 && row.amount > 0 ? m(price(row.valueUsd / row.amount)) : undefined
        const action = tokenRowAction(row, t)
        return (
          <AccountTableRow
            key={row.id}
            testId="portfolio2-wallet-token"
            index={index}
            href={action.href}
            linkLabel={`${action.label} ${rowTicker(row)}`}
            icon={<TokenIcon symbol={row.symbol} size="md" />}
            title={rowTicker(row)}
            // The name, turning to the unit price while the row is hovered, as the ticker does today.
            subtitle={
              <span title={row.name}>
                {unitPrice ? <HoverFlip front={row.name} back={unitPrice} touch={row.name} /> : row.name}
              </span>
            }
            cells={[
              <AccountFigure key="balance" value={m(formatTokenAmount(row.amount))} />,
              <div key="value">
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
              </div>,
            ]}
            action={<AccountAction href={action.href} icon={action.icon} label={action.label} />}
          />
        )
      })}
    </AccountTable>
  )
}

/** One unpledged LP: its pair over its range, its LTV and risk premium, its value over its range status, Pledge. */
function PoolRow({ row, index, facts }: { row: DashboardWalletBalanceRow; index: number; facts: WalletPoolFacts }) {
  const { t } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const { exact } = useCurrency()
  const m = (value: string) => (showDollarAmounts ? value : MASK)
  const name = readablePoolName(row.name)
  // The pair alone (Josue, 5 Dec): the Pools table already says these are LPs, and " LP" stacked the name in three lines.
  // Screen readers still hear "LP" in the row's link.
  const title = name.replace(/\s*\bLP$/i, "")
  const linkName = `${title} LP`
  const visuals = lpPairVisuals({ ...row, name })
  // The venue as the detail pages' chips name it, without its Borrow section's " LPs" ("Uniswap v3 Blue-Chip"): the row
  // already says LP, and the shorter caption fits the narrower Asset column below xl (SW6).
  const venue = heroVenueLabel(facts.venue)
  const icon = visuals ? <PairIcon visuals={visuals} /> : <TokenIcon symbol={row.symbol} size="md" />

  // An LP NFT no Avana market accepts cannot be pledged: it says so and links to a support request for its pool.
  if (row.unsupportedLp) {
    const href = supportRequestHref(row)
    return (
      <AccountTableRow
        index={index}
        testId="portfolio2-wallet-pool"
        href={href}
        linkLabel={`${t("Request support")} ${linkName}`}
        icon={icon}
        title={title}
        subtitle={[venue, t("Not supported yet")].filter(Boolean).join(" · ")}
        cells={[
          <AccountFigure key="ltv" value={DASH} />,
          <AccountFigure key="premium" value={DASH} />,
          <AccountFigure key="value" value={DASH} />,
        ]}
        action={<AccountAction href={href} icon="" label={t("Request support")} />}
      />
    )
  }

  // The venue and the range in plain words (#40): two "USDC / USDT" rows read apart ("Uniswap v4 Loop · Custom range"),
  // and an uneven band's "Custom −65.5% / +189.8%" was unreadable.
  const rangeWords = facts.range ? (facts.range.kind === "full" ? t("Full range") : t("Custom range")) : null
  const subtitle = [venue, rangeWords].filter(Boolean).join(" · ")
  const status = facts.inRange === true ? t("In range") : facts.inRange === false ? t("Out of range") : undefined
  const href = actionPagePath("borrow", "supply", { market: facts.marketId, return: RETURN_HREF })
  return (
    <AccountTableRow
      index={index}
      testId="portfolio2-wallet-pool"
      href={href}
      linkLabel={`${t("Pledge")} ${linkName}`}
      icon={icon}
      title={title}
      subtitle={subtitle}
      cells={[
        // Masked with the amounts, as the current Portfolio's LTV and risk premium cells are.
        <AccountFigure key="ltv" value={facts.ltvPct != null ? m(formatLtvPct(facts.ltvPct)) : DASH} />,
        <AccountFigure
          key="premium"
          value={facts.riskPremiumBps != null ? m(formatPercent(facts.riskPremiumBps / 100)) : DASH}
        />,
        <AccountFigure
          key="value"
          // A failed or zero feed: the LP's value is unknown, never "$0.00".
          value={row.priceUnavailable ? t("Price unavailable") : m(exact(row.valueUsd))}
          caption={status}
        />,
      ]}
      action={<AccountAction href={href} icon="pledge" label={t("Pledge")} primary />}
    />
  )
}
