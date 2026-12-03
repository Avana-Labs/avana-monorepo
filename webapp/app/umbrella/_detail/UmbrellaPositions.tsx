"use client"

import type { ReactNode } from "react"
import { ActionIcon } from "@/app/components/action-icon"
import { ActionMetricHelp } from "@/app/components/action-page/action-metric-help"
import { useOptionalDisplayPreferences } from "@/app/components/display-preferences"
import { DesktopTableSurface, HoverActionGroup, SilentActionHeader } from "@/app/components/market-table-primitives"
import {
  MarketMobileActionFooter,
  MarketMobileCard,
  MarketMobileCardHeader,
  MarketMobileStatList,
  MarketMobileStatRow,
} from "@/app/components/market-card-primitives"
import { TokenIcon } from "@/app/components/token-icon"
import { Button } from "@/components/ui/button"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useTransactAccess } from "@/app/lib/transact-access"
import { assetAmount, rewardValueUsd, useUmbrella, type UmbrellaActionKind } from "@/app/lib/umbrella/session"
import {
  TABLE_INDEX_BODY,
  TABLE_INDEX_COL,
  TABLE_INDEX_HEADER,
  TABLE_ROW_HOVER_BG,
  TABLE_ROW_HOVER_LEFT,
  TABLE_ROW_HOVER_RIGHT,
} from "@/app/lib/ui/table-row-hover"
import {
  ROW_BUTTON_CLASS,
  SECTION_TITLE_CLASS,
  TABLE_CAPTION_CLASS,
  TABLE_CELL_CLASS,
  TABLE_CELL_INDEX_CLASS,
  TABLE_CELL_NUMERIC_CLASS,
  TABLE_CELL_PADDING_CLASS,
  TABLE_HEADER_CELL_CLASS,
  TABLE_HEADER_ROW_CLASS,
  TABLE_ROW_CLASS,
} from "@/app/lib/ui/type-scale"
import { cn } from "@/lib/utils"
import { cooldownStatus } from "./cooldown"
import { formatPct, formatUsd, tokenAmount } from "./format"

type SelectAction = (marketId: string, action: UmbrellaActionKind) => void

/**
 * A figure in a tone: the tone colours the figure itself, so the cell's white text in dark mode does not cover it (as
 * Portfolio 2's account tables do).
 */
function Toned({ tone, children }: { tone?: string; children: ReactNode }) {
  return tone ? <span className={tone}>{children}</span> : <>{children}</>
}

/** A phone card's button: Portfolio 2's h-8 13px row button, across its half of the card. */
const CARD_BUTTON_CLASS = cn(ROW_BUTTON_CLASS, "w-full")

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
      <span className="text-[13px] text-muted-foreground">{notice ?? t("You have no Umbrella positions yet.")}</span>
      {notice ? null : (
        <Button
          size="table"
          variant="table-primary"
          className={ROW_BUTTON_CLASS}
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
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <h2 className={SECTION_TITLE_CLASS}>{t("Umbrella positions")}</h2>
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
              <tr className={TABLE_HEADER_ROW_CLASS}>
                <th className={TABLE_INDEX_HEADER}>#</th>
                <th className={cn(TABLE_HEADER_CELL_CLASS, "px-4")}>
                  {header("Covered reserve", "The Hub asset and eligible Spokes this stake protects.")}
                </th>
                <th className={cn(TABLE_HEADER_CELL_CLASS, "px-4 text-right")}>
                  {header("Deposited", "Your deposited assets, including any stake in cooldown.")}
                </th>
                <th className={cn(TABLE_HEADER_CELL_CLASS, "px-4 text-right")}>
                  {header("In cooldown", "Your stake in an active cooldown or unstake window. It remains slashable.")}
                </th>
                <th className={cn(TABLE_HEADER_CELL_CLASS, "px-4 text-right")}>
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
                      className={cn(TABLE_ROW_CLASS, "group cursor-pointer transition-colors")}
                      onClick={() => onSelectMarket(entry.id)}
                    >
                      <td className={cn(TABLE_INDEX_BODY, TABLE_CELL_INDEX_CLASS, TABLE_ROW_HOVER_LEFT)}>
                        {index + 1}
                      </td>
                      <td className={cn(TABLE_CELL_PADDING_CLASS, TABLE_ROW_HOVER_BG)}>
                        <button
                          type="button"
                          className="flex min-w-0 items-center gap-3 text-left"
                          onClick={() => onSelectMarket(entry.id)}
                        >
                          <TokenIcon symbol={market.symbol} size="md" />
                          <span className="flex min-w-0 flex-col">
                            <span className={cn("truncate", TABLE_CELL_CLASS)}>
                              {market.symbol} {t("reserve")}
                            </span>
                            {market.assetName && market.assetName !== market.symbol ? (
                              <span className={cn("truncate", TABLE_CAPTION_CLASS)}>{market.assetName}</span>
                            ) : null}
                          </span>
                        </button>
                      </td>
                      <td className={cn(TABLE_CELL_PADDING_CLASS, "text-right", TABLE_ROW_HOVER_BG)}>
                        <div className="flex flex-col items-end">
                          <span className={TABLE_CELL_NUMERIC_CLASS}>
                            {masked(tokenAmount(position.staked, market.decimals, market.symbol))}
                          </span>
                          <span className={TABLE_CAPTION_CLASS}>
                            {masked(formatUsd(assetAmount(position.staked, market.decimals) * price))}
                          </span>
                          {position.idle > 0n ? (
                            <span className={TABLE_CAPTION_CLASS}>
                              <Toned tone="text-warning">
                                {t("{amount} not staked").replace(
                                  "{amount}",
                                  masked(tokenAmount(position.idle, market.decimals, market.symbol)),
                                )}
                              </Toned>
                            </span>
                          ) : null}
                        </div>
                      </td>
                      <td className={cn(TABLE_CELL_PADDING_CLASS, "text-right", TABLE_ROW_HOVER_BG)}>
                        <span className={TABLE_CELL_NUMERIC_CLASS}>
                          <Toned tone={cooling > 0n ? "text-warning" : undefined}>
                            {masked(formatUsd(assetAmount(cooling, market.decimals) * price))}
                          </Toned>
                        </span>
                      </td>
                      <td className={cn(TABLE_CELL_PADDING_CLASS, "text-right", TABLE_ROW_HOVER_BG)}>
                        <div className="flex flex-col items-end">
                          <span className={TABLE_CELL_NUMERIC_CLASS}>{masked(formatPct(market.rewardApr))}</span>
                          <span className={TABLE_CAPTION_CLASS}>
                            <Toned tone="text-success">{masked(formatUsd(claimable))}</Toned>
                          </span>
                        </div>
                      </td>
                      <td
                        className={cn("py-1.5 pr-5", TABLE_ROW_HOVER_RIGHT)}
                        onClick={(event) => event.stopPropagation()}
                      >
                        <HoverActionGroup className="justify-end">
                          <Button
                            size="table"
                            variant="table-secondary"
                            className={ROW_BUTTON_CLASS}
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
                {/* The table's row on a phone, on the same scale: 13px text over 12px captions by a 32px icon. */}
                <MarketMobileCardHeader
                  identity={
                    <div className="flex items-center gap-3">
                      <TokenIcon symbol={market.symbol} size="md" />
                      <div className="min-w-0">
                        <div className={cn("truncate", TABLE_CELL_CLASS)}>
                          {market.symbol} {t("reserve")}
                        </div>
                        {market.assetName && market.assetName !== market.symbol ? (
                          <div className={cn("truncate", TABLE_CAPTION_CLASS)}>{market.assetName}</div>
                        ) : null}
                      </div>
                    </div>
                  }
                  metric={
                    <>
                      <div className={TABLE_CELL_NUMERIC_CLASS}>{masked(formatPct(market.rewardApr))}</div>
                      <div className={TABLE_CAPTION_CLASS}>{t("Reward APR")}</div>
                    </>
                  }
                />
                <MarketMobileStatList>
                  <MarketMobileStatRow
                    label={t("Deposited")}
                    value={masked(tokenAmount(position.staked, market.decimals, market.symbol))}
                    valueClassName={TABLE_CELL_NUMERIC_CLASS}
                  />
                  {position.idle > 0n ? (
                    <MarketMobileStatRow
                      label={t("Supplied, not staked")}
                      value={
                        <Toned tone="text-warning">
                          {masked(tokenAmount(position.idle, market.decimals, market.symbol))}
                        </Toned>
                      }
                      valueClassName={TABLE_CELL_NUMERIC_CLASS}
                    />
                  ) : null}
                  <MarketMobileStatRow
                    label={t("Claimable rewards")}
                    value={<Toned tone="text-success">{masked(formatUsd(rewardValueUsd(entry)))}</Toned>}
                    valueClassName={TABLE_CELL_NUMERIC_CLASS}
                  />
                </MarketMobileStatList>
                <div onClick={(event) => event.stopPropagation()}>
                  <MarketMobileActionFooter>
                    <Button
                      variant="brand"
                      className={CARD_BUTTON_CLASS}
                      disabled={!position.rewards.some((reward) => reward.amount > 0n)}
                      onClick={() => onAction(entry.id, "claim")}
                    >
                      <ActionIcon label={t("Claim")} />
                      {t("Claim")}
                    </Button>
                    <Button
                      variant="brand-secondary"
                      className={CARD_BUTTON_CLASS}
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
