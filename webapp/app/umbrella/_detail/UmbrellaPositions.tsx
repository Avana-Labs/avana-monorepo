"use client"

import type { ReactNode } from "react"
import { ActionMetricHelp } from "@/app/components/action-page/action-metric-help"
import { useOptionalDisplayPreferences } from "@/app/components/display-preferences"
import { DesktopTableSurface, SilentActionHeader } from "@/app/components/market-table-primitives"
import { withMutedCents } from "@/app/components/charts/hero-balance-display"
import { FitFigure } from "@/app/lib/ui/fit-figure"
import { FitLine } from "@/app/lib/ui/fit-line"
import {
  MarketMobileCard,
  MarketMobileCardHeader,
  MarketMobileStatList,
  MarketMobileStatRow,
} from "@/app/components/market-card-primitives"
import { TokenIcon } from "@/app/components/token-icon"
import { AssetCell } from "@/app/components/asset-cell"
import { Button } from "@/components/ui/button"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useTransactAccess } from "@/app/lib/transact-access"
import {
  assetAmount,
  rewardValueUsd,
  useUmbrella,
  type UmbrellaActionKind,
  type UmbrellaEntry,
} from "@/app/lib/umbrella/session"
import { TABLE_ROW_HOVER_BG } from "@/app/lib/ui/table-row-hover"
import {
  ROW_BUTTON_CLASS,
  SECTION_TITLE_CLASS,
  TABLE_CELL_NUMERIC_CLASS,
  TABLE_HEADER_CELL_CLASS,
  TABLE_HEADER_ROW_CLASS,
} from "@/app/lib/ui/type-scale"
import { cn } from "@/lib/utils"
import { cooldownStatus } from "./cooldown"
import { formatPct, formatUsd, tokenFigure } from "./format"

type SelectAction = (marketId: string, action: UmbrellaActionKind) => void

function Toned({ tone, children }: { tone?: string; children: ReactNode }) {
  return tone ? <span className={tone}>{children}</span> : <>{children}</>
}

export function reserveCaption(assetName: string | null | undefined): string | null {
  return assetName?.replace(/^Test\s+/i, "") || null
}

/**
 * Each column's width at the type scale, padding included, from its longest case: the reserve's 32px icon by
 * "WETH reserve" and its cooldown tag; Staked's "123,456,789.12 USDC" over its value; Rewards' "$123,456.78" and its
 * header with its help icon; the Claim button. A figure still too wide takes its compact form, the whole one on hover.
 */
export const POSITION_COLUMN_MIN_PX = [262, 178, 124, 96] as const

const CELL_X = "px-3"

/** The narrowest section the table draws whole in, the sum of those columns. */
export const POSITIONS_TABLE_MIN_PX = 660
const TABLE_VIEW_CLASS = "hidden [@container_(min-width:660px)]:block"
const CARDS_VIEW_CLASS = "space-y-4 [@container_(min-width:660px)]:hidden"

/** A row: 62px, a 14px figure over its 12px grey line. */
const ROW_CELL = "h-[62px] py-2 align-middle"
const FIGURE = "whitespace-nowrap font-data text-[14px] leading-5 tabular-nums text-foreground"
const FIGURE_LINE = "whitespace-nowrap text-[12px] leading-4 tabular-nums text-muted-foreground"
/** The row's quick action: a small grey button. */
const ROW_ACTION_CLASS =
  "inline-flex max-w-full shrink-0 items-center whitespace-nowrap rounded-radius-control-secondary bg-muted px-2.5 py-1.5 text-[12px] leading-4 text-foreground transition-colors hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"

const HEADER_ROW_CLASS = cn(TABLE_HEADER_ROW_CLASS, "[&>th]:whitespace-normal [&>th]:leading-4")

const columnShare = (px: number) => `${((px / POSITIONS_TABLE_MIN_PX) * 100).toFixed(3)}%`

export function UmbrellaPositions({
  onSelectMarket,
  onAction,
}: {
  onSelectMarket: (id: string) => void
  onAction: SelectAction
}) {
  const { t } = useTranslation()
  const { entries, loaded } = useUmbrella()
  // A guest by access, which is right from the first render: a signed-in or Sandbox wallet still being read reads "Loading your positions…", never the guest line first.
  const guest = useTransactAccess() === "guest"
  const showAmounts = useOptionalDisplayPreferences()?.showDollarAmounts ?? true
  const masked = (value: string) => (showAmounts ? value : "••••")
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
  const loading = !loaded || entries.some((entry) => entry.market && !entry.position && !entry.walletError)
  const notice = loading
      ? t("Loading your positions…")
      : entries.length === 0 || entries.some((entry) => !entry.market)
        ? t("Can't load market data right now.")
        : entries.some((entry) => entry.walletError)
          ? t("Can't load your balances right now.")
          : null
  const emptyContent = guest ? null : (
    <div className="flex flex-wrap items-center justify-center gap-3">
      <span className="text-[13px] text-muted-foreground">{notice ?? t("You have no Umbrella positions yet.")}</span>
      {notice ? null : (
        <Button
          size="table"
          variant="table-primary"
          className={cn(ROW_BUTTON_CLASS, "max-lg:hidden")}
          onClick={() => entries[0] && onAction(entries[0].id, "stake")}
        >
          {t("Stake")}
        </Button>
      )}
    </div>
  )

  return (
    <section aria-label={t("Umbrella positions")} className="[container-type:inline-size]">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <h2 className={SECTION_TITLE_CLASS}>{t("Umbrella positions")}</h2>
      </div>
      <div className={TABLE_VIEW_CLASS}>
        <DesktopTableSurface className="!rounded-none">
          <table className="w-full min-w-[660px] table-fixed border-separate border-spacing-0 text-[14px]">
            <colgroup>
              {POSITION_COLUMN_MIN_PX.map((px, index) => (
                <col key={index} style={{ width: columnShare(px) }} />
              ))}
            </colgroup>
            <thead>
              {/* A longer translation of a heading wraps inside the 40px strip rather than running into the next. */}
              <tr className={HEADER_ROW_CLASS}>
                <th className={cn(TABLE_HEADER_CELL_CLASS, "ps-4 pe-3")}>
                  {header("Covered reserve", "The Hub asset and eligible Spokes this stake protects.")}
                </th>
                <th className={cn(TABLE_HEADER_CELL_CLASS, CELL_X, "text-end")}>
                  {header("Staked", "Your staked assets, including any stake in cooldown.")}
                </th>
                <th className={cn(TABLE_HEADER_CELL_CLASS, CELL_X, "text-end")}>
                  {header("Rewards", "Rewards you can claim now, read from the contracts.")}
                </th>
                <SilentActionHeader className="pe-4" />
              </tr>
            </thead>
            <tbody>
              {!rows.length ? (
                <tr>
                  <td colSpan={4} className="py-8 pl-5 pr-5 text-center">
                    {emptyContent}
                  </td>
                </tr>
              ) : (
                rows.map((entry) => (
                  <UmbrellaPositionRow
                    key={entry.id}
                    entry={entry}
                    masked={masked}
                    onSelectMarket={onSelectMarket}
                    onAction={onAction}
                  />
                ))
              )}
            </tbody>
          </table>
        </DesktopTableSurface>
      </div>
      <div className={CARDS_VIEW_CLASS}>
        {!rows.length ? (
          emptyContent ? <div className="rounded-radius-lg border border-border bg-card px-4 py-6">{emptyContent}</div> : null
        ) : (
          rows.map((entry) => (
            <UmbrellaPositionCard
              key={entry.id}
              entry={entry}
              masked={masked}
              onSelectMarket={onSelectMarket}
            />
          ))
        )}
      </div>
    </section>
  )
}

function UmbrellaPositionCard({
  entry,
  masked,
  onSelectMarket,
}: {
  entry: UmbrellaEntry
  masked: (value: string) => string
  onSelectMarket: (id: string) => void
}) {
  const { t } = useTranslation()
  const market = entry.market!
  const position = entry.position!
  const status = cooldownStatus(position)
  return (
    <MarketMobileCard onClick={() => onSelectMarket(entry.id)}>
      {/* The table's row on a phone, on the same scale as the asset cell. */}
      <MarketMobileCardHeader
        icon={<TokenIcon symbol={market.symbol} size="md" />}
        name={
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate">{`${market.symbol} ${t("reserve")}`}</span>
            <CooldownTag status={status} />
          </span>
        }
        caption={reserveCaption(market.assetName)}
        value={masked(formatPct(market.rewardApr))}
        valueCaption={t("Reward APY")}
      />
      <MarketMobileStatList>
        <MarketMobileStatRow
          label={t("Staked")}
          value={masked(tokenFigure(position.staked, market.decimals, market.symbol))}
          valueClassName={TABLE_CELL_NUMERIC_CLASS}
        />
        {position.idle > 0n ? (
          <MarketMobileStatRow
            label={t("Deposited, not staked")}
            value={
              <Toned tone="text-warning">{masked(tokenFigure(position.idle, market.decimals, market.symbol))}</Toned>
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
    </MarketMobileCard>
  )
}

function CooldownTag({ status }: { status: ReturnType<typeof cooldownStatus> }) {
  const { t } = useTranslation()
  if (status !== "cooling" && status !== "ready") return null
  return (
    <span
      className={cn(
        "shrink-0 rounded-full px-1.5 py-0.5 text-[11px] font-medium leading-none",
        status === "ready" ? "bg-success/10 text-success" : "bg-warning/10 text-warning",
      )}
    >
      {status === "ready" ? t("Ready to unstake") : t("Cooldown")}
    </span>
  )
}

function UmbrellaPositionRow({
  entry,
  masked,
  onSelectMarket,
  onAction,
}: {
  entry: UmbrellaEntry
  masked: (value: string) => string
  onSelectMarket: (id: string) => void
  onAction: SelectAction
}) {
  const { t } = useTranslation()
  const market = entry.market!
  const position = entry.position!
  const price = Number(market.priceUsd8) / 1e8
  const status = cooldownStatus(position)
  const claimable = rewardValueUsd(entry)
  const stakedUsd = masked(formatUsd(assetAmount(position.staked, market.decimals) * price))
  return (
    <tr className="group cursor-pointer transition-colors" onClick={() => onSelectMarket(entry.id)}>
      <td className={cn(ROW_CELL, "ps-4 pe-3", TABLE_ROW_HOVER_BG)}>
        {/* As wide as its column, so a long name ("GHO fundo de reserva") truncates instead of running under Staked. */}
        <button type="button" className="flex w-full min-w-0 max-w-full text-start" onClick={() => onSelectMarket(entry.id)}>
          {/* The reserve's reward APY under its name: the Rewards column holds dollars only, one unit per column. */}
          <AssetCell
            className="w-full"
            nameClassName="text-[14px] leading-5"
            captionClassName="mt-0 text-[12px] leading-4"
            icon={<TokenIcon symbol={market.symbol} size="md" />}
            name={
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="truncate">{`${market.symbol} ${t("reserve")}`}</span>
                <CooldownTag status={status} />
              </span>
            }
            caption={masked(t("{pct} APY").replace("{pct}", formatPct(market.rewardApr)))}
          />
        </button>
      </td>
      <td className={cn(ROW_CELL, CELL_X, "text-end", TABLE_ROW_HOVER_BG)}>
        {/* The stake over its value; a deposit not staked yet joins that line, so the cell keeps to two lines. */}
        <div className={FIGURE}>
          <FitFigure value={masked(tokenFigure(position.staked, market.decimals, market.symbol))} />
        </div>
        <div className={FIGURE_LINE}>
          {position.idle > 0n ? (
            <FitLine>
              {stakedUsd}
              {" · "}
              <Toned tone="text-warning">
                {t("{amount} not staked").replace(
                  "{amount}",
                  masked(tokenFigure(position.idle, market.decimals, market.symbol)),
                )}
              </Toned>
            </FitLine>
          ) : (
            <FitFigure value={stakedUsd} />
          )}
        </div>
      </td>
      <td className={cn(ROW_CELL, CELL_X, "text-end", TABLE_ROW_HOVER_BG)}>
        <div className={cn(FIGURE, "text-success")}>
          <FitFigure value={masked(formatUsd(claimable))} render={withMutedCents} />
        </div>
      </td>
      <td className={cn(ROW_CELL, "ps-3 pe-4", TABLE_ROW_HOVER_BG)} onClick={(event) => event.stopPropagation()}>
        <div className="flex justify-end">
          <button
            type="button"
            className={cn(ROW_ACTION_CLASS, "max-lg:hidden")}
            disabled={!position.rewards.some((reward) => reward.amount > 0n)}
            onClick={() => onAction(entry.id, "claim")}
          >
            <span className="min-w-0 truncate">{t("Claim")}</span>
          </button>
        </div>
      </td>
    </tr>
  )
}
