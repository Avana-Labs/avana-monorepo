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
  tokenPnl,
} from "@/app/dashboard/dashboard-wallet-tab"
import {
  useBorrowSessionContextOptional,
  useLendSessionContextOptional,
} from "@/app/lib/avana-session/avana-sessions-context"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { depositApyFigures } from "@/app/lib/lend-system/earn-apy"
import { activeLendMarketsBySymbol } from "../use-depositable-tokens"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { fillFeeRate } from "@/app/lib/fees/front-end-fee"
import { formatApy } from "@/app/lib/format"
import { bidiFigure } from "@/app/lib/currency/locale-digits"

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
import { withFigureCents } from "./figure-cents"
import { HoverFlip } from "@/app/lib/ui/token-ticker-price-label"
import { TABLE_CELL_NUMERIC_CLASS } from "@/app/lib/ui/type-scale"
import { useFirstScreenCount } from "@/app/lib/navigation/first-screen"
import { umbrellaTabPath } from "@/app/lib/umbrella/tab-param"
import { useUmbrellaStakes } from "@/app/lib/umbrella/use-umbrella-stakes"
import { cn } from "@/lib/utils"
import { LIST_ROW_PX, walletRowsOnFirstScreen } from "../first-screen-layout"
import { TAB_STATS_GRID_CLASS, TabStat, TabStatLoading } from "../list-primitives"
import { useBandMarkets } from "../use-band-markets"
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
  withMutedDecimals,
  type HoldingsColumn,
} from "./holdings-table"
import { useIsPhone } from "./phone-list"
import { PoolsTable, WALLET_PNL_CLASS } from "./pool-rows"
import { ListTabLoading } from "./tab-loading"
import { usePriceTrends } from "@/app/lib/prices/use-price-trends"
import {
  dayStartUnitBasis,
  livePriceByAssetId,
  lpDayStartUnitBasis,
  recordedUnitBasis,
  walletPoolFacts,
  walletTabFigures,
} from "./wallet-tab-model"
import { swapHref } from "@/app/lib/action-system/swap-address"
import { readablePoolName } from "@/app/lib/pool-names"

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
  const { t, language } = useTranslation()
  // Signed out: no dash, the figure reads None.
  const guest = useTransactAccess() === "guest"
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const { summary } = useCurrency()
  const borrowSession = useBorrowSessionContextOptional()
  const earnRates = useEarnRates(useLendSessionContextOptional()?.state.markets)
  const earnMarkets = useMemo(() => activeLendMarketsBySymbol(earnRates.markets), [earnRates.markets])
  const live = balances === undefined ? walletId : null
  const liveBalances = useConvexProductWalletBalances(live)
  const effectiveBalances = balances ?? liveBalances ?? undefined
  const claimBasis = useConvexClaimBasis(live)
  const sandbox = isSandboxPage()
  const priceFor = useCanonicalPriceFor()
  const recordedBasis = useMemo(
    () => (sandbox ? recordedUnitBasis(effectiveBalances, livePriceByAssetId(priceFor)) : undefined),
    [effectiveBalances, sandbox, priceFor],
  )
  const rows = selectDashboardWalletValueRows(
    buildDashboardWalletBalanceRows({ walletId, balances: effectiveBalances, priceFor }),
  )
  // The P/L reads the day's real price move (DefiLlama's series) on both networks: a Sandbox wallet is funded at the
  // price of the moment it opens, and a chain wallet has no recorded basis, so either alone read "$0.00" or nothing.
  // A token with no series keeps its recorded basis. Until the series is in, no line is drawn rather than a "$0.00" one.
  const trends = usePriceTrends(true)
  const dayBasis = dayStartUnitBasis(rows, trends)
  const basisFor = (assetId: string) =>
    trends === undefined
      ? undefined
      : (dayBasis[assetId.toLowerCase()] ?? recordedBasis?.[assetId.toLowerCase()] ?? claimBasis?.[assetId.toLowerCase()])
  const stakes = useUmbrellaStakes()
  const stakeIds = new Set(
    stakes.rows.map((stake) => umbrellaStakeWalletRow({ ...stake, id: sandbox ? stake.id : `umbrella-stake:${stake.id}` }).assetId),
  )
  const tokens = rows.filter((row) => !row.isLpToken && !isStakeRow(row) && !stakeIds.has(row.assetId.toLowerCase()))
  const pools = rows.filter((row) => row.isLpToken)
  const bands = useBandMarkets(pools.length > 0)
  const onboarding = useConvexWalletOnboardingSummary(live)
  const undeployed = useNetworkModeUndeployed()
  if (walletId && (pending || effectiveBalances === undefined) && !undeployed) {
    const expectsPnl =
      sandbox || trends === undefined || Object.keys(trends).length > 0 || (claimBasis != null && Object.keys(claimBasis).length > 0)
    return (
      <>
        {earnRates.reader}
        <ListTabLoading
          stats={["Tokens + LPs", ...(expectsPnl ? ["Unrealized P/L"] : []), "Fee discount", "Member since"]}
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
  const poolEntries = pools.map((row) => {
    const facts = walletPoolFacts(row, { markets: borrowSession?.state.markets, bands })
    return {
      row,
      facts,
      unitBasis: trends === undefined ? undefined : lpDayStartUnitBasis(row, facts.marketName ?? readablePoolName(row.name), trends, facts.inRange),
    }
  })
  // The wallet's P/L is the sum of the lines its rows show: every token's and every unpledged LP's.
  const poolBasis = new Map(poolEntries.map((entry) => [entry.row.assetId.toLowerCase(), entry.unitBasis]))
  const pnlBasisFor = (assetId: string) => {
    const id = assetId.toLowerCase()
    return poolBasis.has(id) ? poolBasis.get(id) : basisFor(assetId)
  }
  const walletPnl = sumWalletPnl([...tokens, ...pools], pnlBasisFor)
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
      {earnRates.reader}
      {/* A wallet with no recorded cost basis has no P/L to show: the stat is left out, never "$0.00" or a bare dash.
          One with no discount reads "None". */}
      <div className={TAB_STATS_GRID_CLASS}>
        <TabStat label={t("Tokens + LPs")} value={m(summary(figures.balanceUsd))} />
        {trends === undefined && tokens.length + pools.length > 0 ? (
          <TabStatLoading label={t("Unrealized P/L")} />
        ) : walletPnl ? (
          <TabStat
            label={t("Unrealized P/L")}
            value={m(bidiFigure(`${pnlSign}${summary(pnlDir === 0 ? 0 : Math.abs(walletPnl.pnlUsd))}`))}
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

function isStakeRow(row: DashboardWalletBalanceRow) {
  return row.sourceLabel === "Umbrella"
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

/** The price on a token's second line, only where the Price column is hidden (the column's `wideOnly` widths). */
const NARROW_PRICE_CLASS = "hidden md:max-lg:inline lg:max-xl:inline"

/** The Wallet's tokens from md: Token | Price | APY | Balance | Value | Unrealized P/L, the first five rows, then "View all tokens".
    Under 1280 the Price column steps aside and the price joins the ticker's line, so names like "Coinbase Staked ETH" stay whole. */
function tokenHoldingColumns(t: (key: string) => string): HoldingsColumn[] {
  return [
    { id: "price", label: t("Price"), px: 96, wideOnly: true },
    { id: "apy", label: t("APY"), px: 72 },
    { id: "balance", label: t("Balance"), px: 140 },
    { id: "value", label: t("Value"), px: 124 },
    { id: "pnl", label: t("Unrealized P/L"), px: 112 },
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
      <HoldingsTable columns={tokenHoldingColumns(t)} assetLabel={t("Token")} testId="portfolio2-wallet-tokens">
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
  const price = unitUsd === undefined ? DASH : m(holdingPrice(unitUsd, ctx, exact))
  // Where the Price column steps aside (under 1280), the price rides on the ticker's line so the name keeps its room.
  const subtitle = (
    <>
      {ticker}
      {unitUsd === undefined ? null : <span className={NARROW_PRICE_CLASS}> · {price}</span>}
    </>
  )
  return (
    <HoldingsRow
      testId="portfolio2-wallet-token"
      href={action.href}
      linkLabel={`${action.label} ${ticker}`}
      identity={<HoldingsIdentity icon={<TokenIcon symbol={row.symbol} size="md" />} title={rowName(row)} subtitle={subtitle} />}
      cells={[
        <HoldingsFigure key="price" value={price} render={withMutedDecimals} />,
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
