"use client"

import { memo, useMemo } from "react"
import { useAmountDisplayPreferences } from "@/app/components/display-preferences"
import { TokenIcon } from "@/app/components/token-icon"
import {
  ValueWithPnl,
  WalletMetricHeader,
  formatMemberSince,
  pnlDirection,
  sumWalletPnl,
} from "@/app/dashboard/dashboard-wallet-tab"
import { useBorrowSessionContextOptional } from "@/app/lib/avana-session/avana-sessions-context"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { fillFeeRate } from "@/app/lib/fees/front-end-fee"
import { formatTokenAmount } from "@/app/lib/format"
import { formatNumber } from "@/app/lib/currency/format"

/** A wallet balance to two decimals, as Earn's and every token amount reads ("3.65", never "3.6513"); dust keeps its digits. */
const balanceFigure = (amount: number) =>
  Number.isFinite(amount) && Math.abs(amount) >= 0.01
    ? formatNumber(amount, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : formatTokenAmount(amount, undefined, { display: true })
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useTransactAccess } from "@/app/lib/transact-access"
import { isSandboxPage, useNetworkModeUndeployed } from "@/app/lib/network-mode/client"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { sameValue } from "@/app/lib/same-value"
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
import { marketTokenName } from "@/app/lib/markets/token-names"
import { HoverFlip } from "@/app/lib/ui/token-ticker-price-label"
import { TABLE_CELL_NUMERIC_CLASS } from "@/app/lib/ui/type-scale"
import { useFirstScreenCount } from "@/app/lib/navigation/first-screen"
import { umbrellaTabPath } from "@/app/lib/umbrella/tab-param"
import { useUmbrellaStakes } from "@/app/lib/umbrella/use-umbrella-stakes"
import { cn } from "@/lib/utils"
import { LIST_ROW_PX, walletRowsOnFirstScreen } from "../first-screen-layout"
import { ListHeading, TAB_STATS_GRID_CLASS, TabStat, noteFigure } from "../list-primitives"
import { useBandMarkets } from "../use-band-markets"
import {
  AccountAction,
  AccountFigure,
  AccountTable,
  AccountTableRow,
  type AccountTableColumn,
} from "./account-table"
import { EmptyList } from "./earn-tab"
import { PoolsTable } from "./pool-rows"
import { ListTabLoading } from "./tab-loading"
import {
  livePriceByAssetId,
  recordedUnitBasis,
  walletPoolFacts,
  walletTabFigures,
} from "./wallet-tab-model"

const RETURN_HREF = "/portfolio?tab=wallet"
const MASK = "••••"
const DASH = "—"
/** The value over its P/L at the shared table size (DS1): 15px over 13px. */
const WALLET_VALUE_CLASS = "text-[15px] md:text-[15px]"
/**
 * The P/L under the value at every width, phones included: one line, cut with an ellipsis rather than
 * wrapped. A phone's balance is a pick away in the header's menu (C49).
 */
const WALLET_PNL_CLASS = "mt-0 max-w-full truncate text-[13px]"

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
 * Portfolio 2's Wallet tab: four stats, the wallet's tokens, then its unpledged LPs. It reads the same balances, P/L
 * basis and membership as the current Portfolio's Wallet tab; `balances`, when given, replaces the live read.
 */
export function WalletTab({
  walletId,
  balances,
  pending = false,
  pageOpening = false,
}: {
  walletId: string
  balances?: UserAssetBalance[]
  /** The page's figures are not all in yet (the hero's own signal): the loading frame, never "$0.00" or seed prices. */
  pending?: boolean
  /** The page itself is in its first frame (it starts at its top); otherwise the tab is drawn where the page is scrolled to. */
  pageOpening?: boolean
}) {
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
  // Umbrella stake tokens are not listed here: the Umbrella page shows and unstakes them. A stake token
  // the wallet read lists like any other token is left out too.
  const stakes = useUmbrellaStakes()
  const stakeIds = new Set(
    stakes.rows.map((stake) => umbrellaStakeWalletRow({ ...stake, id: sandbox ? stake.id : `umbrella-stake:${stake.id}` }).assetId),
  )
  const tokens = rows.filter((row) => !row.isLpToken && !isStakeRow(row) && !stakeIds.has(row.assetId.toLowerCase()))
  // Pledged LPs are left out by `selectDashboardWalletValueRows`: they are on the Borrow tab.
  const pools = rows.filter((row) => row.isLpToken)
  const bands = useBandMarkets(pools.length > 0)
  const onboarding = useConvexWalletOnboardingSummary(live)
  const undeployed = useNetworkModeUndeployed()
  if (walletId && (pending || effectiveBalances === undefined) && !undeployed) {
    // The placeholder draws the stats the loaded tab will: no P/L slot where the wallet has no cost basis (a chain
    // wallet with no recorded claim basis), so the row does not lose a figure when the balances land.
    const expectsPnl = sandbox || (claimBasis != null && Object.keys(claimBasis).length > 0)
    return (
      <ListTabLoading
        stats={["Tokens + LPs", ...(expectsPnl ? ["Unrealized P/L"] : []), "Fee discount", "Member since"]}
        heading="Tokens"
        columns={tokenColumns(t)}
        onRetry={refreshWalletBalances}
      />
    )
  }

  const m = (value: string) => (showDollarAmounts ? value : MASK)
  // A click's first frame draws the rows the window shows; the rest follow right after it, their room held.
  const firstScreen = walletRowsOnFirstScreen(tokens.length, pageOpening || typeof window === "undefined" ? 0 : window.scrollY)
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
    tokens.length === 1 ? t("1 token") : t("{count} tokens").replace("{count}", String(tokens.length))

  return (
    <section className="space-y-8" aria-label={t("Wallet balances")} data-testid="portfolio2-wallet-tab">
      {/* A wallet with no recorded cost basis has no P/L to show: the stat is left out, never "$0.00" or a bare dash.
          One with no discount reads "None". */}
      <div className={TAB_STATS_GRID_CLASS}>
        <TabStat label={t("Tokens + LPs")} value={m(summary(figures.balanceUsd))} />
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
        <ListHeading title={t("Tokens")} note={`${tokenCount} · ${noteFigure(m(summary(figures.tokensUsd)))}`} />
        {tokens.length === 0 ? (
          <EmptyList text={t("No wallet balances found.")} />
        ) : (
          <TokensTable rows={tokens} basisFor={basisFor} firstRows={firstScreen.tokens} />
        )}
      </section>

      <section>
        <ListHeading
          title={t("Pools")}
          note={t("Unpledged LP · {value}").replace("{value}", noteFigure(m(summary(figures.poolsUsd))))}
        />
        {pools.length === 0 ? (
          <EmptyList text={t("No LP positions in this wallet.")} />
        ) : (
          <PoolsTable
            entries={pools.map((row) => ({
              row,
              facts: walletPoolFacts(row, { markets: borrowSession?.state.markets, bands }),
            }))}
            returnHref={RETURN_HREF}
            firstRows={firstScreen.pools}
          />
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
 * The name a token row leads with: the catalog's (Aave's) name, the one Earn shows, so a wallet row never reads
 * "stETH / stETH". An Umbrella stake row keeps its own ("Staked GHO"): its symbol is the staked asset's, for the icon.
 */
function rowName(row: DashboardWalletBalanceRow) {
  return row.sourceLabel === "Umbrella" ? row.name : marketTokenName(row.symbol, row.name)
}

/**
 * The wallet's tokens in the Portfolio's one table (P32): #, name over ticker, balance, value over P/L, then Swap.
 */
function TokensTable({
  rows,
  basisFor,
  firstRows,
}: {
  rows: readonly DashboardWalletBalanceRow[]
  basisFor: (assetId: string) => number | undefined
  /** The rows a click's first frame draws: those the window shows. */
  firstRows: number
}) {
  const { t } = useTranslation()
  const drawn = useFirstScreenCount(rows.length, firstRows)
  return (
    <AccountTable
      columns={tokenColumns(t)}
      assetLabel={<WalletMetricHeader label={t("Asset")} help={t("A token held directly in your connected wallet.")} />}
      actionLabel={t("Swap")}
    >
      {rows.slice(0, drawn).map((row, index) => (
        <TokenRow key={row.id} row={row} index={index} unitBasis={basisFor(row.assetId)} />
      ))}
      {drawn < rows.length ? (
        // The room of the rows that follow the first frame, so the page is its full length from the start.
        <tr aria-hidden data-testid="portfolio2-rows-to-come">
          <td colSpan={5} className="p-0" style={{ height: (rows.length - drawn) * LIST_ROW_PX }} />
        </tr>
      ) : null}
    </AccountTable>
  )
}

/** One token, drawn again only when what it shows changed. */
const TokenRow = memo(function TokenRow({
  row,
  index,
  unitBasis,
}: {
  row: DashboardWalletBalanceRow
  index: number
  unitBasis: number | undefined
}) {
  const { t } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const { exact, price } = useCurrency()
  const m = (value: string) => (showDollarAmounts ? value : MASK)
  const unitPrice = row.valueUsd > 0 && row.amount > 0 ? m(price(row.valueUsd / row.amount)) : undefined
  const action = tokenRowAction(row, t)
  const ticker = rowTicker(row)
  const name = rowName(row)
  return (
    <AccountTableRow
      testId="portfolio2-wallet-token"
      index={index}
      href={action.href}
      linkLabel={`${action.label} ${rowTicker(row)}`}
      icon={<TokenIcon symbol={row.symbol} size="md" />}
      // The name big, the ticker small, as on Earn (name over ticker); the ticker turns to the unit price while
      // the row is hovered.
      title={<span title={name}>{name}</span>}
      subtitle={unitPrice ? <HoverFlip front={ticker} back={unitPrice} touch={ticker} /> : ticker}
      cells={[
        <AccountFigure key="balance" value={m(balanceFigure(row.amount))} />,
        <div key="value">
          {row.priceUnavailable ? (
            // A failed or zero feed: the token's value is unknown, never "$0.00".
            <span className={cn(TABLE_CELL_NUMERIC_CLASS, "text-muted-foreground")}>{t("Price unavailable")}</span>
          ) : (
            <ValueWithPnl
              row={row}
              priceUsdAtClaim={unitBasis}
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
}, sameValue)
