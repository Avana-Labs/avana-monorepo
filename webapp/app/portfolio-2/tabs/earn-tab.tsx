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
import { formatTokenQuantity } from "@/app/lib/currency/format"
import { useCurrency } from "@/app/lib/currency/use-currency"
import type { PortfolioLendTabData } from "@/app/lib/data/providers/portfolio/types"
import { riskPremiumLabel } from "@/app/lib/borrow-market-rows"
import { formatApy } from "@/app/lib/format"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { resolveRequestedLendMarketId } from "@/app/lib/lend-system/market-ids"
import { requestLendPositionsRefresh } from "@/app/lib/lend-system/use-chain-lend-positions"
import { useNetworkModeUndeployed } from "@/app/lib/network-mode/client"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { ListHeading, TAB_STATS_GRID_CLASS, TabStat } from "../list-primitives"
import type { DepositableToken } from "../use-depositable-tokens"
import { AccountAction, AccountFigure, AccountTable, AccountTableRow, type AccountTableColumn } from "./account-table"
import { ListTabLoading } from "./tab-loading"

const EMPTY_LEND_TAB: PortfolioLendTabData = { investments: [], positions: [], strategyBuckets: [], history: [] }
const MASK = "••••"
const RETURN_HREF = "/portfolio?tab=lend"

/**
 * The deposits table's value columns, which its loading frame draws too (M1). A phone keeps what is supplied, with its
 * APY under it ("Supplied · APY"); from sm the APY and the interest earned join it. Below xl the Withdraw column gives
 * way, and the row's tap opens Withdraw.
 */
function depositColumns(t: (key: string) => string): AccountTableColumn[] {
  return [
    { id: "supplied", label: t("Deposited"), kind: "metric", showFrom: "phone" },
    { id: "apy", label: t("APY"), kind: "compact", showFrom: "sm" },
    { id: "earned", label: t("Earned"), kind: "metric", showFrom: "sm" },
  ]
}

/**
 * What the wallet can deposit: its APY over a year's earnings at every width, and from sm the wallet's balance of the
 * token over its value, as the detail pages' tables show it; below xl the row's tap opens Deposit.
 */
function depositableColumns(t: (key: string) => string): AccountTableColumn[] {
  return [
    { id: "apy", label: t("APY"), kind: "compact", showFrom: "phone" },
    { id: "wallet", label: t("Wallet balance"), kind: "metric", showFrom: "sm" },
  ]
}

/** The Lend data the current Portfolio shows, valued at live prices (the table sums to the headline). */
export function usePortfolioLendData() {
  const { walletId } = useAvanaIdentity()
  const lendSession = useLendSessionContext()
  const priceFor = useCanonicalPriceFor()
  const live = useDashboardLendLive(walletId, lendSession)
  const data = useMemo<PortfolioLendTabData>(
    () => repriceLendInvestments(live ?? EMPTY_LEND_TAB, priceFor),
    [live, priceFor],
  )
  return { data, loaded: Boolean(live), lendSession, walletId }
}

type LendInvestment = PortfolioLendTabData["investments"][number]

/** The wallet's open deposits, largest first: what My deposits lists and the phone bar's Withdraw acts on. */
export function openDeposits(investments: readonly LendInvestment[]): LendInvestment[] {
  return investments
    .filter((inv) => inv.status !== "closed" && inv.suppliedUsd > 0)
    .sort((left, right) => right.suppliedUsd - left.suppliedUsd)
}

/**
 * The Lend market a deposit's actions and page open on. A deposit without its market id is found by its token among
 * this network's markets: its bare symbol is a Sandbox id, and on Sepolia "/earn/assets/weth" was a 404 (the market is
 * "sepolia-ethereum-weth").
 */
export const depositMarketId = (
  inv: LendInvestment,
  markets?: Readonly<Record<string, { asset: { symbol: string } }>>,
) => inv.marketId ?? (markets && resolveRequestedLendMarketId(markets, inv.symbol)) ?? inv.symbol.toLowerCase()

/** Yearly earnings of `amountUsd` at `apyPct`. */
export function yearlyEarningsUsd(amountUsd: number, apyPct: number): number {
  return amountUsd > 0 && apyPct > 0 ? (amountUsd * apyPct) / 100 : 0
}

/** Earn: four figures, the wallet's deposits, then what it can deposit from its wallet. */
export function EarnTab({
  lend,
  depositable,
}: {
  lend: ReturnType<typeof usePortfolioLendData>
  depositable: readonly DepositableToken[]
}) {
  const { t } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const { exact, summary } = useCurrency()
  const { data, loaded, lendSession, walletId } = lend
  const metrics = buildLendBalanceMetrics(data)
  const undeployed = useNetworkModeUndeployed()
  const m = (value: string) => (showDollarAmounts ? value : MASK)

  if (walletId && (!lendSession.positionsLoaded || !loaded) && !undeployed)
    return (
      <ListTabLoading
        stats={["Total deposited", "Net APY", "Interest earned", "Next 30 days"]}
        heading="My deposits"
        columns={depositColumns(t)}
        onRetry={requestLendPositionsRefresh}
      />
    )

  const deposits = openDeposits(data.investments)

  return (
    <div className="space-y-8">
      <div className={TAB_STATS_GRID_CLASS}>
        <TabStat label={t("Total deposited")} value={m(summary(metrics.totalSuppliedUsd))} />
        <TabStat label={t("Net APY")} value={formatApy(metrics.netApyPct)} />
        <TabStat
          label={t("Interest earned")}
          // Right after a deposit nothing has accrued yet: $0.00, never a dash (Josue, 17 Dec).
          // Counts up live at the deposits' blended rate, from the recorded figure.
          value={
            showDollarAmounts ? (
              <LiveAccruingUsd
                baseUsd={metrics.interestKnown === false ? 0 : metrics.interestEarnedUsd}
                ratePerYearUsd={metrics.totalSuppliedUsd * (metrics.netApyPct / 100)}
                // Each deposit's interest is as of its own last accrual: the sum counts from their blended time (N4).
                asOfMs={blendedAsOfMs(
                  deposits.map((inv) => ({ asOfMs: inv.interestAsOfMs, ratePerYearUsd: inv.suppliedUsd * (inv.apyPct / 100) })),
                )}
                monotonic
                // The app's $ figure: cents, never "$211.6429" (review, 22 Dec).
                fractionDigits={2}
              />
            ) : (
              MASK
            )
          }
        />
        <TabStat label={t("Next 30 days")} value={m(`+${summary(metrics.projectedEarnings30dUsd)}`)} />
      </div>

      <section>
        <ListHeading
          title={t("My deposits")}
          note={t("{count} assets").replace("{count}", String(deposits.length))}
        />
        {deposits.length === 0 ? (
          <EmptyList text={t("No deposits yet. Deposit an asset to start earning.")} />
        ) : (
          <AccountTable columns={depositColumns(t)} actionLabel={t("Withdraw")}>
            {deposits.map((inv, index) => {
              const marketId = depositMarketId(inv, lendSession.state.markets)
              const earned = inv.interestKnown === false ? null : (inv.interestUsd ?? inv.earnedUsd)
              const href = actionPagePath("lend", "withdraw", { market: marketId, return: RETURN_HREF })
              const rate = depositApyFigures(lendSession.state.markets[marketId], inv.apyPct)
              // What today has earned so far, counting up live (Josue, 22 Dec), to the cent and named, as Borrow's Debt
              // line ("+$4.11 today").
              const today =
                showDollarAmounts && inv.suppliedUsd * inv.apyPct > 0 ? (
                  <>
                    <LiveEarnedTodayUsd
                      ratePerYearUsd={inv.suppliedUsd * (inv.apyPct / 100)}
                      totalUsd={earned ?? 0}
                      asOfMs={inv.interestAsOfMs}
                    />{" "}
                    {t("today")}
                  </>
                ) : undefined
              return (
                <AccountTableRow
                  key={inv.id}
                  index={index}
                  testId="portfolio2-earn-deposit"
                  href={href}
                  linkLabel={`${t("Withdraw")} ${inv.symbol}`}
                  icon={<TokenIcon symbol={inv.symbol} size="md" />}
                  title={inv.symbol}
                  subtitle={m(formatTokenQuantity(inv.balance, inv.symbol))}
                  cells={[
                    // A phone has no Earned column: the green "today" line sits under Deposited there, one line
                    // (QA 23 Dec: the small green lines show on phones too). From sm it stays under Earned.
                    <AccountFigure
                      key="supplied"
                      value={m(exact(inv.suppliedUsd))}
                      caption={today ? <span className="sm:hidden" data-testid="earn-deposit-today-phone">{today}</span> : undefined}
                    />,
                    // Earn's own APY cell: the rate, and under it the green "+X%" borrowers' risk premiums add to it.
                    <AccountFigure
                      key="apy"
                      value={formatApy(rate.baseApyPct)}
                      caption={depositPremium(rate.premiumApyPct)}
                    />,
                    // As Value on the Wallet tab: the figure to the cent, and under it today's line.
                    <AccountFigure
                      key="earned"
                      value={
                        showDollarAmounts ? (
                          <LiveAccruingUsd
                            baseUsd={earned ?? 0}
                            ratePerYearUsd={inv.suppliedUsd * (inv.apyPct / 100)}
                            asOfMs={inv.interestAsOfMs}
                            monotonic
                            fractionDigits={2}
                          />
                        ) : (
                          MASK
                        )
                      }
                      caption={today}
                    />,
                  ]}
                  action={<AccountAction href={href} icon="withdraw" label={t("Withdraw")} />}
                />
              )
            })}
          </AccountTable>
        )}
      </section>

      <section>
        <ListHeading title={t("Available to deposit")} note={t("From your wallet")} />
        {depositable.length === 0 ? (
          <EmptyList text={t("No wallet tokens can be deposited right now.")} />
        ) : (
          <AccountTable columns={depositableColumns(t)} actionLabel={t("Deposit")}>
            {depositable.map((token, index) => {
              const href = actionPagePath("lend", "deposit", { market: token.marketId, return: RETURN_HREF })
              const rate = depositApyFigures(lendSession.state.markets[token.marketId], token.apyPct)
              return (
                <AccountTableRow
                  key={token.marketId}
                  index={index}
                  testId="portfolio2-earn-depositable"
                  href={href}
                  linkLabel={`${t("Deposit")} ${token.symbol}`}
                  icon={<TokenIcon symbol={token.symbol} size="md" />}
                  title={token.symbol}
                  // Phones have no Wallet balance column: the amount held stays under the name there.
                  subtitle={
                    <>
                      <span className="sm:hidden">
                        {m(t("{amount} in wallet").replace("{amount}", formatTokenQuantity(token.balance, "").trim()))}
                      </span>
                      <span className="max-sm:hidden">{t("Available to deposit")}</span>
                    </>
                  }
                  cells={[
                    // As My deposits and Earn's list: the base Deposit APY, its green "+X%" on the caption line (23 Dec).
                    <AccountFigure
                      key="apy"
                      value={formatApy(rate.baseApyPct)}
                      caption={
                        <>
                          {depositPremium(rate.premiumApyPct)}
                          {depositPremium(rate.premiumApyPct) ? " · " : null}
                          {m(
                            t("≈ {amount} a year").replace(
                              "{amount}",
                              summary(yearlyEarningsUsd(token.valueUsd, token.apyPct)),
                            ),
                          )}
                        </>
                      }
                    />,
                    <AccountFigure
                      key="wallet"
                      value={m(formatTokenQuantity(token.balance, token.symbol))}
                      caption={m(exact(token.valueUsd))}
                    />,
                  ]}
                  action={<AccountAction href={href} icon="deposit" label={t("Deposit")} primary />}
                />
              )
            })}
          </AccountTable>
        )}
      </section>
    </div>
  )
}

/** The green "+X%" under a deposit's APY, as Earn's list shows it (`riskPremiumLabel`); none where nothing is added. */
function depositPremium(premiumApyPct: number) {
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
