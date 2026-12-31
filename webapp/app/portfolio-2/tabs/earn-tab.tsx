"use client"

import { depositApyFigures } from "@/app/lib/lend-system/earn-apy"
import { LiveAccruingUsd, LiveEarnedTodayUsd, blendedAsOfMs } from "@/app/dashboard/live-accrual"
import { useMemo } from "react"
import { useAmountDisplayPreferences } from "@/app/components/display-preferences"
import { TokenIcon } from "@/app/components/token-icon"
import { buildLendBalanceMetrics, repriceLendInvestments } from "@/app/dashboard/dashboard-tab-metrics"
import { useDashboardLendLive } from "@/app/dashboard/use-dashboard-lend-live"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { useAvanaIdentity, useLendSessionContext } from "@/app/lib/avana-session/avana-sessions-provider"
import { useCurrency } from "@/app/lib/currency/use-currency"
import type { PortfolioLendTabData } from "@/app/lib/data/providers/portfolio/types"
import { riskPremiumLabel } from "@/app/lib/borrow-market-rows"
import { formatApy } from "@/app/lib/format"
import { bidiFigure } from "@/app/lib/currency/locale-digits"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { resolveRequestedLendMarketId } from "@/app/lib/lend-system/market-ids"
import { requestLendPositionsRefresh } from "@/app/lib/lend-system/use-chain-lend-positions"
import { useNetworkModeUndeployed, useSandboxPage } from "@/app/lib/network-mode/client"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { TAB_STATS_GRID_CLASS, TabStat } from "../list-primitives"
import { usePricesLive } from "../use-live-prices"
import { useSteadyFigures } from "../use-steady-figures"
import { useEarnRates } from "../use-earn-rates"
import { AccountFigure, AccountRowActions, AccountTable, AccountTableRow, type AccountTableColumn } from "./account-table"
import { LP_ROW_ACTIONS_PX } from "./lp-table"
import { swapFromHref } from "@/app/borrow/_detail/ui/detail-wallet-balances"
import { marketHref } from "@/app/lib/market-address/book"
import {
  HoldingsFigure,
  HoldingsHeading,
  HoldingsIdentity,
  HoldingsRow,
  HoldingsTable,
  ViewAllButton,
  holdingAmount,
  useFirstRows,
  type HoldingsColumn,
} from "./holdings-table"
import { useIsPhone } from "./phone-list"
import { ListTabLoading } from "./tab-loading"
import { marketTokenName } from "@/app/lib/markets/token-names"
import { TokenTickerPriceLabel } from "@/app/lib/ui/token-ticker-price-label"

const EMPTY_LEND_TAB: PortfolioLendTabData = { investments: [], positions: [], strategyBuckets: [], history: [] }
const MASK = "••••"
const DASH = "—"
const RETURN_HREF = "/portfolio?tab=lend"

function depositColumns(t: (key: string) => string): AccountTableColumn[] {
  return [
    { id: "supplied", label: t("Deposited"), kind: "metric", showFrom: "phone" },
    { id: "apy", label: t("APY"), kind: "compact", showFrom: "sm" },
    { id: "earned", label: t("Earned"), kind: "metric", showFrom: "sm" },
  ]
}

/** My deposits from md: Asset | APY | Balance | Value | Earned, figures on the right. */
function depositHoldingColumns(t: (key: string) => string): HoldingsColumn[] {
  return [
    { id: "apy", label: t("APY"), px: 88 },
    { id: "balance", label: t("Balance"), px: 160 },
    { id: "value", label: t("Value"), px: 148 },
    { id: "earned", label: t("Earned"), px: 120 },
  ]
}

/** `keepCopy`: whether this reader keeps the tab's copy of the figures; one valued at other prices must not. */
export function usePortfolioLendData({ keepCopy = true }: { keepCopy?: boolean } = {}) {
  const { walletId } = useAvanaIdentity()
  const lendSession = useLendSessionContext()
  const priceFor = useCanonicalPriceFor()
  const live = useDashboardLendLive(walletId, lendSession)
  const data = useMemo<PortfolioLendTabData>(
    () => repriceLendInvestments(live ?? EMPTY_LEND_TAB, priceFor),
    [live, priceFor],
  )
  // The tab shows the deposits at the live prices only, as the hero's Deposited does: priced from the server's seed
  // first, Total deposited read $300,000.00, then $299,962.36 once the prices answered.
  const pricesLive = usePricesLive()
  const read = Boolean(live) && lendSession.positionsLoaded && pricesLive
  // A Sandbox reload paints the tab's last deposits (its tab copy, as the hero's) while the Sandbox engine starts.
  const sandbox = useSandboxPage()
  const copy = useSteadyFigures(sandbox && walletId ? `sandbox-earn:${walletId}` : null, data, read, { session: true, keepCopy })
  const tabData = read ? data : sandbox && walletId ? copy : null
  return { data, loaded: Boolean(live), lendSession, walletId, tabData, tabReady: tabData !== null }
}

type LendInvestment = PortfolioLendTabData["investments"][number]

export function openDeposits(investments: readonly LendInvestment[]): LendInvestment[] {
  return investments
    .filter((inv) => inv.status !== "closed" && inv.suppliedUsd > 0)
    .sort((left, right) => right.suppliedUsd - left.suppliedUsd)
}

export const depositMarketId = (
  inv: LendInvestment,
  markets?: Readonly<Record<string, { asset: { symbol: string } }>>,
) => inv.marketId ?? (markets && resolveRequestedLendMarketId(markets, inv.symbol)) ?? inv.symbol.toLowerCase()

export function EarnTab({ lend }: { lend: ReturnType<typeof usePortfolioLendData> }) {
  const { t } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const { summary } = useCurrency()
  const { lendSession, walletId } = lend
  const data = lend.tabData ?? lend.data
  const ready = lend.tabReady
  const metrics = buildLendBalanceMetrics(data)
  const undeployed = useNetworkModeUndeployed()
  const earnRates = useEarnRates(lendSession.state.markets)
  const m = (value: string) => (showDollarAmounts ? value : MASK)

  if (walletId && !ready && !undeployed)
    return (
      <>
        {earnRates.reader}
        <ListTabLoading
          stats={["Total deposited", "Net APY", "Interest earned", "Next 30 days"]}
          heading="My deposits"
          columns={depositColumns(t)}
          holdingColumns={depositHoldingColumns(t)}
          holdingActions
          onRetry={requestLendPositionsRefresh}
        />
      </>
    )

  const deposits = openDeposits(data.investments)

  return (
    <div className="space-y-8">
      {earnRates.reader}
      <div className={TAB_STATS_GRID_CLASS}>
        <TabStat label={t("Total deposited")} value={m(summary(metrics.totalSuppliedUsd))} />
        <TabStat label={t("Net APY")} value={formatApy(metrics.netApyPct)} />
        <TabStat
          label={t("Interest earned")}
          // Right after a deposit nothing has accrued yet: $0.00, never a dash.
          value={
            showDollarAmounts ? (
              <LiveAccruingUsd
                baseUsd={metrics.interestKnown === false ? 0 : metrics.interestEarnedUsd}
                ratePerYearUsd={metrics.totalSuppliedUsd * (metrics.netApyPct / 100)}
                // Each deposit's interest is as of its own last accrual: the sum counts from their blended time.
                asOfMs={blendedAsOfMs(
                  deposits.map((inv) => ({
                    asOfMs: inv.interestAsOfMs,
                    ratePerYearUsd: inv.suppliedUsd * (inv.apyPct / 100),
                  })),
                )}
                monotonic
                // The app's $ figure: cents, never "$211.6429".
                fractionDigits={2}
              />
            ) : (
              MASK
            )
          }
        />
        <TabStat label={t("Next 30 days")} value={m(bidiFigure(`+${summary(metrics.projectedEarnings30dUsd)}`))} />
      </div>

      <section>
        <HoldingsHeading
          title={t("My deposits")}
          total={deposits.length > 0 ? m(summary(metrics.totalSuppliedUsd)) : null}
          count={deposits.length === 1 ? t("1 asset") : t("{count} assets").replace("{count}", String(deposits.length))}
        />
        {deposits.length === 0 ? (
          <EmptyList text={t("No deposits yet. Deposit an asset to start earning.")} />
        ) : (
          <DepositsTable deposits={deposits} markets={lendSession.state.markets} earnRates={earnRates} />
        )}
      </section>
    </div>
  )
}

type DepositFacts = {
  inv: LendInvestment
  marketId: string
  href: string
  earned: number | null
  rate: ReturnType<typeof depositApyFigures> | null
}

function DepositsTable({
  deposits,
  markets,
  earnRates,
}: {
  deposits: readonly LendInvestment[]
  markets: Parameters<typeof depositMarketId>[1]
  earnRates: ReturnType<typeof useEarnRates>
}) {
  const { t } = useTranslation()
  const phone = useIsPhone()
  const facts = deposits.map((inv): DepositFacts => {
    const marketId = depositMarketId(inv, markets)
    return {
      inv,
      marketId,
      href: actionPagePath("lend", "withdraw", { market: marketId, return: RETURN_HREF }),
      earned: inv.interestKnown === false ? null : (inv.interestUsd ?? inv.earnedUsd),
      rate: earnRates.ratesKnown ? depositApyFigures(earnRates.markets[marketId], inv.apyPct) : null,
    }
  })
  const { shown, more, showAll } = useFirstRows(facts)
  if (phone)
    return (
      <AccountTable columns={depositColumns(t)} actionLabel={t("Withdraw")}>
        {facts.map((entry) => (
          <PhoneDepositRow key={entry.inv.id} {...entry} />
        ))}
      </AccountTable>
    )
  return (
    <>
      <HoldingsTable
        columns={depositHoldingColumns(t)}
        assetLabel={t("Asset")}
        testId="portfolio2-earn-deposits"
        actionPx={LP_ROW_ACTIONS_PX}
        actionLabel={t("Quick actions")}
      >
        {shown.map((entry) => (
          <DepositRow key={entry.inv.id} {...entry} />
        ))}
      </HoldingsTable>
      {more ? <ViewAllButton label={t("View all deposits")} onClick={showAll} /> : null}
    </>
  )
}

/** What a deposit has earned, counting up live, and today's share of it under it, as the Wallet tab's change line ("▲ +$4.11"). */
function useEarnedFigures({ inv, earned }: Pick<DepositFacts, "inv" | "earned">) {
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const ratePerYearUsd = inv.suppliedUsd * (inv.apyPct / 100)
  const today =
    showDollarAmounts && inv.suppliedUsd * inv.apyPct > 0 ? (
      <LiveEarnedTodayUsd ratePerYearUsd={ratePerYearUsd} totalUsd={earned ?? 0} asOfMs={inv.interestAsOfMs} />
    ) : undefined
  const total = showDollarAmounts ? (
    <LiveAccruingUsd baseUsd={earned ?? 0} ratePerYearUsd={ratePerYearUsd} asOfMs={inv.interestAsOfMs} monotonic fractionDigits={2} />
  ) : (
    MASK
  )
  return { total, today }
}

function DepositRow({ inv, marketId, href, earned, rate }: DepositFacts) {
  const { t } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const { exact } = useCurrency()
  const m = (value: string) => (showDollarAmounts ? value : MASK)
  const { total, today } = useEarnedFigures({ inv, earned })
  const swap = swapFromHref(inv.symbol, RETURN_HREF)
  return (
    <HoldingsRow
      testId="portfolio2-earn-deposit"
      href={href}
      linkLabel={`${t("Withdraw")} ${inv.symbol}`}
      // As the Earn page's rows: Deposit, then Withdraw, the market's page and a swap of the token.
      action={
        <AccountRowActions
          href={actionPagePath("lend", "deposit", { market: marketId, return: RETURN_HREF })}
          label={t("Deposit")}
          menuLabel={t("More actions")}
          product="earn"
          menu={[
            { label: t("Withdraw"), icon: "withdraw", href },
            { label: t("View details"), icon: "view", href: marketHref("earn", marketId), group: "navigate" },
            ...(swap ? [{ label: `${t("Swap")} ${inv.symbol}`, icon: "swap", group: "navigate" as const, href: swap }] : []),
          ]}
        />
      }
      // As the Earn page: the token's name over its ticker.
      identity={
        <HoldingsIdentity icon={<TokenIcon symbol={inv.symbol} size="md" />} title={marketTokenName(inv.symbol)} subtitle={inv.symbol} />
      }
      cells={[
        // The rate before the premium, and the green "+X%" the market's risk premium adds under it, as Earn reads it.
        <HoldingsFigure key="apy" value={rate ? formatApy(rate.baseApyPct) : DASH} caption={rate ? depositPremium(rate.premiumApyPct) : undefined} />,
        <HoldingsFigure key="balance" value={m(holdingAmount(inv.balance, inv.symbol))} />,
        <HoldingsFigure key="value" value={m(exact(inv.suppliedUsd))} cents />,
        <HoldingsFigure key="earned" value={total} caption={today} />,
      ]}
    />
  )
}

function PhoneDepositRow({ inv, href, earned, rate }: DepositFacts) {
  const { t } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const { exact } = useCurrency()
  const m = (value: string) => (showDollarAmounts ? value : MASK)
  const { total, today } = useEarnedFigures({ inv, earned })
  return (
    <AccountTableRow
      testId="portfolio2-earn-deposit"
      href={href}
      linkLabel={`${t("Withdraw")} ${inv.symbol}`}
      icon={<TokenIcon symbol={inv.symbol} size="md" />}
      // As the Earn page: the token's name over its ticker, which turns into its price on hover.
      title={marketTokenName(inv.symbol)}
      subtitle={<TokenTickerPriceLabel symbol={inv.symbol} />}
      cells={[
        // The token amount with its symbol; the currency figure under it follows the chosen currency.
        <AccountFigure key="supplied" value={m(holdingAmount(inv.balance, inv.symbol))} caption={m(exact(inv.suppliedUsd))} />,
        rate ? (
          <AccountFigure key="apy" value={formatApy(rate.baseApyPct)} caption={depositPremium(rate.premiumApyPct)} />
        ) : (
          <AccountFigure key="apy" value={DASH} />
        ),
        <AccountFigure key="earned" value={total} caption={today} />,
      ]}
    />
  )
}

export function depositPremium(premiumApyPct: number) {
  const label = riskPremiumLabel(premiumApyPct)
  return label ? (
    <span className="tabular-nums text-success" data-testid="risk-premium-label">
      {label}
    </span>
  ) : undefined
}

export function EmptyList({ text }: { text: string }) {
  return (
    <div className="rounded-radius-card border border-dashed border-border px-6 py-8 text-center text-[13px] text-muted-foreground">
      {text}
    </div>
  )
}
