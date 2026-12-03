"use client"

import { ActionIcon } from "@/app/components/action-icon"
import { ActionMetricHelp } from "@/app/components/action-page/action-metric-help"
import { useOptionalDisplayPreferences } from "@/app/components/display-preferences"
import { DesktopTableSurface, HoverActionGroup, SilentActionHeader } from "@/app/components/market-table-primitives"
import {
  MarketMobileActionFooter,
  MarketMobileCard,
  MarketMobileCardHeader,
  MarketMobileIdentityText,
  MarketMobileMetric,
  MarketMobileStatList,
  MarketMobileStatRow,
  MARKET_MOBILE_CTA_CLASS,
} from "@/app/components/market-card-primitives"
import { TokenIcon } from "@/app/components/token-icon"
import { Button } from "@/components/ui/button"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useTransactAccess } from "@/app/lib/transact-access"
import { assetAmount, rewardValueUsd, useUmbrella, type UmbrellaActionKind } from "@/app/lib/umbrella/session"
import {
  TABLE_CELL_NUMERIC,
  TABLE_CELL_SECONDARY,
  TABLE_HEADER_CELL,
  TABLE_HEADER_ROW,
  TABLE_INDEX_BODY,
  TABLE_INDEX_COL,
  TABLE_INDEX_HEADER,
  TABLE_ROW_HOVER_BG,
  TABLE_ROW_HOVER_LEFT,
  TABLE_ROW_HOVER_RIGHT,
} from "@/app/lib/ui/table-row-hover"
import { cn } from "@/lib/utils"
import { cooldownStatus } from "./cooldown"
import { formatPct, formatUsd, tokenAmount } from "./format"

type SelectAction = (marketId: string, action: UmbrellaActionKind) => void

/** The sandbox positions table and mobile cards backed by live shares and rewards. */
export function UmbrellaPositions({
  onSelectMarket,
  onAction,
}: {
  onSelectMarket: (id: string) => void
  onAction: SelectAction
}) {
  const { t } = useTranslation()
  const { entries, loaded } = useUmbrella()
  // A guest by access, which is right from the first render: a signed-in or Sandbox wallet still being read reads
  // "Loading your positions…", never the guest line first.
  const guest = useTransactAccess() === "guest"
  const showAmounts = useOptionalDisplayPreferences()?.showDollarAmounts ?? true
  const masked = (value: string) => (showAmounts ? value : "••••")
  // Only reserves the wallet has a stake, unstaked supply or rewards in; a wallet balance alone is not a position.
  const rows = entries.filter(
    (entry) =>
      entry.market &&
      entry.position &&
      (entry.position.staked > 0n ||
        entry.position.idle > 0n ||
        entry.position.rewards.some((reward) => reward.amount > 0n)),
  )
  const header = (label: string, hint: string) => (
    <span className="inline-flex items-center gap-1.5">
      {t(label)}
      <ActionMetricHelp text={t(hint)} topic={t(label)} />
    </span>
  )
  // Empty-states spec, section 5 (Josue, 2 Dec 2026): a guest gets one line, a read in flight or one that failed says
  // so, and only a wallet whose reserves all read with nothing in them has "no positions yet", with Stake.
  const loading = !loaded || entries.some((entry) => entry.market && !entry.position && !entry.walletError)
  const notice = guest
    ? t("Connect a wallet to see your positions.")
    : loading
      ? t("Loading your positions…")
      : entries.length === 0 || entries.some((entry) => !entry.market)
        ? t("Can't load market data right now.")
        : entries.some((entry) => entry.walletError)
          ? t("Can't load your balances right now.")
          : null
  const emptyContent = (
    <div className="flex flex-wrap items-center justify-center gap-3">
      <span className="text-[14px] text-muted-foreground">{notice ?? t("You have no Umbrella positions yet.")}</span>
      {notice ? null : (
        <Button
          size="table"
          variant="table-primary"
          className="w-auto"
          onClick={() => entries[0] && onAction(entries[0].id, "stake")}
        >
          <ActionIcon label={t("Stake")} />
          {t("Stake")}
        </Button>
      )}
    </div>
  )

  return (
    <section aria-label={t("Umbrella positions")}>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <h2 className="text-[22px] font-medium leading-none tracking-[-0.03em] text-foreground md:text-[24px]">
          {t("Umbrella positions")}
        </h2>
      </div>
      <div className="hidden md:block">
        <DesktopTableSurface className="!rounded-none">
          <table className="w-full min-w-[640px] table-fixed border-separate border-spacing-0 text-[13px]">
            <colgroup>
              <col className={TABLE_INDEX_COL} />
              <col className="w-[30%]" />
              <col className="w-[18%]" />
              <col className="w-[15%]" />
              <col className="w-[15%]" />
              <col className="w-[18%]" />
            </colgroup>
            <thead>
              <tr className={TABLE_HEADER_ROW}>
                <th className={TABLE_INDEX_HEADER}>#</th>
                <th className={cn(TABLE_HEADER_CELL, "px-4")}>
                  {header("Covered reserve", "The Hub asset and eligible Spokes this stake protects.")}
                </th>
                <th className={cn(TABLE_HEADER_CELL, "px-4 text-right")}>
                  {header("Deposited", "Your deposited assets, including any stake in cooldown.")}
                </th>
                <th className={cn(TABLE_HEADER_CELL, "px-4 text-right")}>
                  {header("In cooldown", "Your stake in an active cooldown or unstake window. It remains slashable.")}
                </th>
                <th className={cn(TABLE_HEADER_CELL, "px-4 text-right")}>
                  {header("Rewards", "Current reward APR and the claimable rewards read from the contracts.")}
                </th>
                <SilentActionHeader className="pr-5" />
              </tr>
            </thead>
            <tbody>
              {!rows.length ? (
                <tr>
                  <td colSpan={6} className="py-8 pl-5 pr-5 text-center">
                    {emptyContent}
                  </td>
                </tr>
              ) : (
                rows.map((entry, index) => {
                  const market = entry.market!
                  const position = entry.position!
                  const price = Number(market.priceUsd8) / 1e8
                  const cooling = ["cooling", "ready"].includes(cooldownStatus(position)) ? position.cooldownAssets : 0n
                  const claimable = rewardValueUsd(entry)
                  return (
                    <tr
                      key={entry.id}
                      className="group cursor-pointer transition-colors"
                      onClick={() => onSelectMarket(entry.id)}
                    >
                      <td className={cn(TABLE_INDEX_BODY, TABLE_ROW_HOVER_LEFT)}>{index + 1}</td>
                      <td className={cn("px-4 py-3.5", TABLE_ROW_HOVER_BG)}>
                        <button
                          type="button"
                          className="flex min-w-0 items-center gap-2.5 text-left"
                          onClick={() => onSelectMarket(entry.id)}
                        >
                          <TokenIcon symbol={market.symbol} size="table" />
                          <span className="flex min-w-0 flex-col">
                            <span className="truncate text-[15px] font-medium tracking-[-0.03em]">
                              {market.symbol} {t("reserve")}
                            </span>
                            {market.assetName && market.assetName !== market.symbol ? (
                              <span className="mt-0.5 truncate text-[13px] text-muted-foreground">
                                {market.assetName}
                              </span>
                            ) : null}
                          </span>
                        </button>
                      </td>
                      <td className={cn("px-4 py-3.5 text-right", TABLE_ROW_HOVER_BG)}>
                        <div className="flex flex-col items-end">
                          <span className={TABLE_CELL_NUMERIC}>
                            {masked(tokenAmount(position.staked, market.decimals, market.symbol))}
                          </span>
                          <span className={TABLE_CELL_SECONDARY}>
                            {masked(formatUsd(assetAmount(position.staked, market.decimals) * price))}
                          </span>
                          {position.idle > 0n ? (
                            <span className={cn(TABLE_CELL_SECONDARY, "text-warning")}>
                              {t("{amount} not staked").replace(
                                "{amount}",
                                masked(tokenAmount(position.idle, market.decimals, market.symbol)),
                              )}
                            </span>
                          ) : null}
                        </div>
                      </td>
                      <td className={cn("px-4 py-3.5 text-right", TABLE_ROW_HOVER_BG)}>
                        <span className={cn(TABLE_CELL_NUMERIC, cooling > 0n && "text-warning")}>
                          {masked(formatUsd(assetAmount(cooling, market.decimals) * price))}
                        </span>
                      </td>
                      <td className={cn("px-4 py-3.5 text-right", TABLE_ROW_HOVER_BG)}>
                        <div className="flex flex-col items-end">
                          <span className={TABLE_CELL_NUMERIC}>{masked(formatPct(market.rewardApr))}</span>
                          <span className={cn(TABLE_CELL_SECONDARY, "text-success")}>
                            {masked(formatUsd(claimable))}
                          </span>
                        </div>
                      </td>
                      <td
                        className={cn("py-3.5 pr-5", TABLE_ROW_HOVER_RIGHT)}
                        onClick={(event) => event.stopPropagation()}
                      >
                        <HoverActionGroup className="justify-end">
                          <Button
                            size="table"
                            variant="table-secondary"
                            className="w-auto"
                            disabled={!position.rewards.some((reward) => reward.amount > 0n)}
                            onClick={() => onAction(entry.id, "claim")}
                          >
                            <ActionIcon label={t("Claim")} />
                            {t("Claim")}
                          </Button>
                        </HoverActionGroup>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </DesktopTableSurface>
      </div>
      <div className="space-y-4 md:hidden">
        {!rows.length ? (
          <div className="rounded-radius-lg border border-border bg-card px-4 py-6">{emptyContent}</div>
        ) : (
          rows.map((entry) => {
            const market = entry.market!
            const position = entry.position!
            return (
              <MarketMobileCard key={entry.id} onClick={() => onSelectMarket(entry.id)}>
                <MarketMobileCardHeader
                  identity={
                    <div className="flex items-center gap-2.5">
                      <TokenIcon symbol={market.symbol} size="table" />
                      <MarketMobileIdentityText
                        title={`${market.symbol} ${t("reserve")}`}
                        subtitle={market.assetName && market.assetName !== market.symbol ? market.assetName : undefined}
                      />
                    </div>
                  }
                  metric={<MarketMobileMetric value={masked(formatPct(market.rewardApr))} label={t("Reward APR")} />}
                />
                <MarketMobileStatList>
                  <MarketMobileStatRow
                    label={t("Deposited")}
                    value={masked(tokenAmount(position.staked, market.decimals, market.symbol))}
                  />
                  {position.idle > 0n ? (
                    <MarketMobileStatRow
                      label={t("Supplied, not staked")}
                      value={masked(tokenAmount(position.idle, market.decimals, market.symbol))}
                      valueClassName="text-warning"
                    />
                  ) : null}
                  <MarketMobileStatRow
                    label={t("Claimable rewards")}
                    value={masked(formatUsd(rewardValueUsd(entry)))}
                    valueClassName="text-success"
                  />
                </MarketMobileStatList>
                <div onClick={(event) => event.stopPropagation()}>
                  <MarketMobileActionFooter>
                    <Button
                      variant="brand"
                      className={MARKET_MOBILE_CTA_CLASS}
                      disabled={!position.rewards.some((reward) => reward.amount > 0n)}
                      onClick={() => onAction(entry.id, "claim")}
                    >
                      <ActionIcon label={t("Claim")} />
                      {t("Claim")}
                    </Button>
                    <Button
                      variant="brand-secondary"
                      className={MARKET_MOBILE_CTA_CLASS}
                      onClick={() => onAction(entry.id, "stake")}
                    >
                      <ActionIcon label={t("Stake")} />
                      {t("Stake")}
                    </Button>
                  </MarketMobileActionFooter>
                </div>
              </MarketMobileCard>
            )
          })
        )}
      </div>
    </section>
  )
}
