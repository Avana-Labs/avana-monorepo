"use client"

import { memo, useMemo } from "react"
import { useAmountDisplayPreferences } from "@/app/components/display-preferences"
import { TokenIcon } from "@/app/components/token-icon"
import { ActionSheetLink } from "@/app/components/action-page/action-sheet-link"
import { LIST_ACTION_BUTTON } from "@/app/lib/ui/market-list-table"
import { ValueWithPnl, WalletMetricHeader, tokenPnl } from "@/app/dashboard/dashboard-wallet-tab"
import { useLendSessionContextOptional } from "@/app/lib/avana-session/avana-sessions-context"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { depositApyFigures } from "@/app/lib/lend-system/earn-apy"
import { activeLendMarketsBySymbol } from "../use-depositable-tokens"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { formatApy } from "@/app/lib/format"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useNetworkModeUndeployed } from "@/app/lib/network-mode/client"
import { sameValue } from "@/app/lib/same-value"
import type { UserAssetBalance } from "@/app/lib/swap-system/contracts"
import { refreshWalletBalances } from "@/app/lib/swap-system/use-convex-wallet-balances"
import type { DashboardWalletBalanceRow } from "@/app/lib/swap-system/wallet-balances"
import { formatTokenDisplaySymbol } from "@/app/lib/token-icons"
import { marketTokenName } from "@/app/lib/markets/token-names"
import { withFigureCents } from "./figure-cents"
import { HoverFlip } from "@/app/lib/ui/token-ticker-price-label"
import { TABLE_CELL_NUMERIC_CLASS } from "@/app/lib/ui/type-scale"
import { useFirstScreenCount } from "@/app/lib/navigation/first-screen"
import { umbrellaTabPath } from "@/app/lib/umbrella/tab-param"
import { cn } from "@/lib/utils"
import { LIST_ROW_PX, walletRowsOnFirstScreen } from "../first-screen-layout"
import { useEarnRates } from "../use-earn-rates"
import {
  AccountFigure,
  AccountTable,
  AccountTableRow,
  type AccountTableColumn,
} from "./account-table"
import { EmptyList, depositPremium } from "./earn-tab"
import {
  HoldingsFigure,
  HoldingsHeading,
  HoldingsIdentity,
  HoldingsRow,
  HoldingsTable,
  PnlFigure,
  ViewAllButton,
  holdingAmount,
  holdingPrice,
  useFirstRows,
  type HoldingsColumn,
} from "./holdings-table"
import { useIsPhone } from "./phone-list"
import { PoolsTable, WALLET_PNL_CLASS } from "./pool-rows"
import { ListTabLoading } from "./tab-loading"
import { isStakeRow, useWalletHoldings } from "./use-wallet-holdings"
import { walletTabFigures } from "./wallet-tab-model"
import { swapHref } from "@/app/lib/action-system/swap-address"

const RETURN_HREF = "/portfolio?tab=wallet"
const MASK = "••••"
const DASH = "—"
type EarnMarketsBySymbol = ReturnType<typeof activeLendMarketsBySymbol>
const WALLET_VALUE_CLASS = "text-[15px] md:text-[15px]"

function tokenColumns(t: (key: string) => string): AccountTableColumn[] {
  return [
    // The Earn deposit APY of the token, as Earn lists it; a phone keeps Value and picks APY from its header's menu.
    { id: "apy", label: t("APY"), kind: "compact", showFrom: "sm" },
    {
      id: "balance",
      label: <WalletMetricHeader label={t("Balance")} help={t("The amount of this token in your wallet.")} />,
      // A short figure's width ("5,555.56"; a longer one fits itself to it): the Asset column keeps the room for the names.
      kind: "rate",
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
  const { t } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const { summary } = useCurrency()
  const earnRates = useEarnRates(useLendSessionContextOptional()?.state.markets)
  const earnMarkets = useMemo(() => activeLendMarketsBySymbol(earnRates.markets), [earnRates.markets])
  const { effectiveBalances, tokens, pools, poolEntries, basisFor } = useWalletHoldings(walletId, balances)
  const undeployed = useNetworkModeUndeployed()
  if (walletId && (pending || effectiveBalances === undefined) && !undeployed) {
    return (
      <>
        {earnRates.reader}
        <ListTabLoading
          stats={[]}
          heading="Tokens"
          columns={tokenColumns(t)}
          holdingColumns={tokenHoldingColumns(t)}
          onRetry={refreshWalletBalances}
        />
      </>
    )
  }

  const m = (value: string) => (showDollarAmounts ? value : MASK)
  const firstScreen = walletRowsOnFirstScreen(tokens.length, pageOpening || typeof window === "undefined" ? 0 : window.scrollY)
  const figures = walletTabFigures(tokens, pools)
  const tokenCount =
    tokens.length === 1 ? t("1 token") : t("{count} tokens").replace("{count}", String(tokens.length))

  // The wallet's P/L, discount and first day show in the Portfolio's Overview, beside the chart.
  return (
    <section className="space-y-12" aria-label={t("Wallet balances")} data-testid="portfolio2-wallet-tab">
      {earnRates.reader}
      <section>
        <HoldingsHeading title={t("Tokens")} total={m(summary(figures.tokensUsd))} count={tokenCount} />
        {tokens.length === 0 ? (
          <EmptyList text={t("No wallet balances found.")} />
        ) : (
          <TokensTable
            rows={tokens}
            basisFor={basisFor}
            earnMarkets={earnMarkets}
            ratesKnown={earnRates.ratesKnown}
            firstRows={firstScreen.tokens}
          />
        )}
      </section>

      <section>
        <HoldingsHeading
          title={t("Pools")}
          total={m(summary(figures.poolsUsd))}
          count={pools.length === 1 ? t("1 position") : t("{count} positions").replace("{count}", String(pools.length))}
        />
        {pools.length === 0 ? (
          <EmptyList text={t("No LP positions in this wallet.")} />
        ) : (
          <PoolsTable
            entries={poolEntries}
            returnHref={RETURN_HREF}
            firstRows={firstScreen.pools}
          />
        )}
      </section>
    </section>
  )
}

function tokenRowAction(row: DashboardWalletBalanceRow, t: (key: string) => string, depositMarketId?: string) {
  const stake = isStakeRow(row)
  // A token Earn takes is deposited from here; one it does not is swapped.
  if (!stake && depositMarketId)
    return {
      href: actionPagePath("lend", "deposit", { market: depositMarketId, return: RETURN_HREF }),
      label: t("Deposit"),
      icon: "deposit",
      primary: true,
    }
  return {
    primary: false,
    href: stake ? umbrellaTabPath("unstake", row.symbol) : swapHref({ from: row.assetId }),
    label: stake ? t("Unstake") : t("Swap"),
    icon: stake ? "unstake" : "swap",
  }
}

function rowTicker(row: DashboardWalletBalanceRow) {
  const ticker = formatTokenDisplaySymbol(row.symbol)
  return row.sourceLabel === "Umbrella" ? `stk${ticker}` : ticker
}

/** The name a token row leads with: the catalog's (Aave's) name, the one Earn shows, so a wallet row never reads "stETH / stETH". */
function rowName(row: DashboardWalletBalanceRow) {
  return row.sourceLabel === "Umbrella" ? row.name : marketTokenName(row.symbol, row.name)
}

/** One button's room at the row's end: Swap (Unstake for an Umbrella share). */
const TOKEN_ROW_ACTION_PX = { lg: 88, xl: 88 } as const

/** The Wallet's tokens from md: Asset | APY | Balance | Value | Unrealized P/L, the first five rows, then "View all tokens".
    The price is the ticker's other face, shown on hover, as in Earn's tables. */
function tokenHoldingColumns(t: (key: string) => string): HoldingsColumn[] {
  return [
    { id: "apy", label: t("APY"), px: 72 },
    { id: "balance", label: t("Balance"), px: 140 },
    { id: "value", label: t("Value"), px: 124 },
    // Wide enough for its header at full size, so it reads the same size as the Pools table's, never shrunk to fit.
    { id: "pnl", label: t("Unrealized P/L"), px: 128 },
  ]
}

type TokenRowFacts = {
  row: DashboardWalletBalanceRow
  unitBasis: number | undefined
  depositMarketId: string | undefined
  apyPct: number | undefined
  premiumApyPct: number | undefined
}

function TokensTable({
  rows,
  basisFor,
  earnMarkets,
  ratesKnown,
  firstRows,
}: {
  rows: readonly DashboardWalletBalanceRow[]
  basisFor: (assetId: string) => number | undefined
  earnMarkets: EarnMarketsBySymbol
  /** Whether the Earn rates are in: until then a deposit's APY is a dash, never the catalog's. */
  ratesKnown: boolean
  firstRows: number
}) {
  const phone = useIsPhone()
  const facts = rows.map((row): TokenRowFacts => {
    const earn = isStakeRow(row) ? undefined : earnMarkets.get(row.symbol.toUpperCase())
    const rate = earn && ratesKnown ? depositApyFigures(earn.market, earn.market.supplyApy * 100) : undefined
    return {
      row,
      unitBasis: basisFor(row.assetId),
      depositMarketId: earn?.slug,
      apyPct: rate?.baseApyPct,
      premiumApyPct: rate?.premiumApyPct,
    }
  })
  return phone ? <PhoneTokensTable facts={facts} firstRows={firstRows} /> : <TokenHoldings facts={facts} />
}

function TokenHoldings({ facts }: { facts: readonly TokenRowFacts[] }) {
  const { t } = useTranslation()
  const { shown, more, showAll } = useFirstRows(facts)
  return (
    <>
      <HoldingsTable
        columns={tokenHoldingColumns(t)}
        assetLabel={t("Asset")}
        testId="portfolio2-wallet-tokens"
        actionPx={TOKEN_ROW_ACTION_PX}
        actionLabel={t("Quick actions")}
      >
        {shown.map((entry) => (
          <TokenHoldingRow key={entry.row.id} {...entry} />
        ))}
      </HoldingsTable>
      {more ? <ViewAllButton label={t("View all tokens")} onClick={showAll} /> : null}
    </>
  )
}

const TokenHoldingRow = memo(function TokenHoldingRow({ row, unitBasis, depositMarketId, apyPct }: TokenRowFacts) {
  const { t } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const { exact, ctx } = useCurrency()
  const m = (value: string) => (showDollarAmounts ? value : MASK)
  const action = tokenRowAction(row, t, depositMarketId)
  const ticker = rowTicker(row)
  const unitUsd = !row.priceUnavailable && row.valueUsd > 0 && row.amount > 0 ? row.valueUsd / row.amount : undefined
  // Every token swaps from its row; an Umbrella share, which cannot, unstakes.
  const stake = isStakeRow(row)
  const button = stake
    ? { href: umbrellaTabPath("unstake", row.symbol), label: t("Unstake") }
    : { href: swapHref({ from: row.assetId, return: RETURN_HREF }), label: t("Swap") }
  // The ticker flips to the unit price on hover, as in Earn's tables.
  const subtitle = unitUsd === undefined ? ticker : <HoverFlip front={ticker} back={m(holdingPrice(unitUsd, ctx, exact))} />
  return (
    <HoldingsRow
      testId="portfolio2-wallet-token"
      href={action.href}
      linkLabel={`${action.label} ${ticker}`}
      action={
        // The small grey button Earn's rows and For you use.
        <ActionSheetLink href={button.href} className={LIST_ACTION_BUTTON}>
          {button.label}
        </ActionSheetLink>
      }
      identity={<HoldingsIdentity icon={<TokenIcon symbol={row.symbol} size="md" />} title={rowName(row)} subtitle={subtitle} />}
      cells={[
        <HoldingsFigure key="apy" value={apyPct !== undefined ? formatApy(apyPct) : DASH} />,
        <HoldingsFigure key="balance" value={m(holdingAmount(row.amount, ticker))} />,
        // A failed or zero feed: the token's value is unknown, never "$0.00".
        row.priceUnavailable ? (
          <HoldingsFigure key="value" value={t("Price unavailable")} toneClassName="text-muted-foreground" />
        ) : (
          <HoldingsFigure key="value" value={m(exact(row.valueUsd))} cents />
        ),
        <PnlFigure
          key="pnl"
          pnl={row.priceUnavailable ? null : tokenPnl(row, unitBasis)}
          exact={exact}
          masked={!showDollarAmounts}
        />,
      ]}
    />
  )
}, sameValue)

/** A phone's tokens: the list table it always had (name · the figure picked), its figures in the same style. */
function PhoneTokensTable({ facts, firstRows }: { facts: readonly TokenRowFacts[]; firstRows: number }) {
  const { t } = useTranslation()
  const drawn = useFirstScreenCount(facts.length, firstRows)
  return (
    <AccountTable
      columns={tokenColumns(t)}
      assetLabel={<WalletMetricHeader label={t("Asset")} help={t("A token held directly in your connected wallet.")} />}
      assetTakesSpare
    >
      {facts.slice(0, drawn).map((entry) => (
        <TokenRow key={entry.row.id} {...entry} />
      ))}
      {drawn < facts.length ? (
        <tr aria-hidden data-testid="portfolio2-rows-to-come">
          <td colSpan={5} className="p-0" style={{ height: (facts.length - drawn) * LIST_ROW_PX }} />
        </tr>
      ) : null}
    </AccountTable>
  )
}

const TokenRow = memo(function TokenRow({
  row,
  unitBasis,
  depositMarketId,
  apyPct,
  premiumApyPct,
}: TokenRowFacts) {
  const { t } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const { exact, price } = useCurrency()
  const m = (value: string) => (showDollarAmounts ? value : MASK)
  const unitPrice = row.valueUsd > 0 && row.amount > 0 ? m(price(row.valueUsd / row.amount)) : undefined
  const action = tokenRowAction(row, t, depositMarketId)
  const ticker = rowTicker(row)
  const name = rowName(row)
  return (
    <AccountTableRow
      testId="portfolio2-wallet-token"
      href={action.href}
      linkLabel={`${action.label} ${ticker}`}
      icon={<TokenIcon symbol={row.symbol} size="md" />}
      // The name big, the ticker small, as on Earn (name over ticker); the ticker turns to the unit price while the row is hovered.
      title={<span title={name}>{name}</span>}
      subtitle={unitPrice ? <HoverFlip front={ticker} back={unitPrice} touch={ticker} /> : ticker}
      cells={[
        apyPct !== undefined ? (
          <AccountFigure key="apy" value={formatApy(apyPct)} caption={depositPremium(premiumApyPct ?? 0)} />
        ) : (
          <AccountFigure key="apy" value={DASH} />
        ),
        <AccountFigure key="balance" value={m(holdingAmount(row.amount, ticker))} />,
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
              valueRender={withFigureCents}
              pnlClassName={WALLET_PNL_CLASS}
              className="max-sm:items-end"
            />
          )}
        </div>,
      ]}
    />
  )
}, sameValue)
