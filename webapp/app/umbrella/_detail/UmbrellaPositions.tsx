"use client"

import type { ReactNode } from "react"
import { ActionMetricHelp } from "@/app/components/action-page/action-metric-help"
import { useOptionalDisplayPreferences } from "@/app/components/display-preferences"
import { DesktopTableSurface, HoverActionGroup, SilentActionHeader } from "@/app/components/market-table-primitives"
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
import {
  TABLE_INDEX_BODY,
  TABLE_INDEX_HEADER,
  TABLE_ROW_HOVER_BG,
  TABLE_ROW_HOVER_LEFT,
  TABLE_ROW_HOVER_RIGHT,
} from "@/app/lib/ui/table-row-hover"
import {
  ROW_BUTTON_CLASS,
  SECTION_TITLE_CLASS,
  TABLE_CAPTION_CLASS,
  TABLE_CELL_INDEX_CLASS,
  TABLE_CELL_NUMERIC_CLASS,
  TABLE_CELL_PADDING_CLASS,
  TABLE_HEADER_CELL_CLASS,
  TABLE_HEADER_ROW_CLASS,
  TABLE_ROW_CLASS,
} from "@/app/lib/ui/type-scale"
import { cn } from "@/lib/utils"
import { cooldownStatus } from "./cooldown"
import { formatPct, formatUsd, tokenFigure } from "./format"

type SelectAction = (marketId: string, action: UmbrellaActionKind) => void

/**
 * A figure in a tone: the tone colours the figure itself, so the cell's white text in dark mode does not cover it (as
 * Portfolio 2's account tables do).
 */
function Toned({ tone, children }: { tone?: string; children: ReactNode }) {
  return tone ? <span className={tone}>{children}</span> : <>{children}</>
}

/** The asset's name under its reserve, without a testnet token's "Test" ("Test GHO" reads "GHO", S7-59). */
export function reserveCaption(assetName: string | null | undefined): string | null {
  return assetName?.replace(/^Test\s+/i, "") || null
}

/**
 * M36: each column's narrowest whole width at the type scale, padding included: the #; the reserve's 32px icon by
 * "WETH reserve"; Deposited's "99,999.99 USDC"; In cooldown's and Rewards' headers with their help icons; the h-8 Claim
 * button. The table takes them as shares of its width, so its columns never add up to more than the section. The reserve
 * column has the room the figures' columns spare (R1#20, 23 Dec 2026: "USDC rese…" cut by 5px at 1440, where the
 * section is the table's 680px). The cells inset 12px rather than the lists' 16px (CELL_X below), and In cooldown has the
 * room "In cooldown ⓘ" needs on one line (P9, 23 Dec: it wrapped at 1440), as do the German, French, Portuguese,
 * Russian and Turkish headings; a longer translation still wraps to two lines at most inside its strip. T10 (23 Dec):
 * with the shorter reserve words ("WETH Reserve", the longest at ~101px) the reserve column gives 4px and In cooldown
 * 1px to Rewards, so "Recompensas" and "Récompenses" (~82px) stay inside their column instead of running into Claim's.
 */
export const POSITION_COLUMN_MIN_PX = [40, 170, 124, 125, 107, 108] as const

/** The cells' side padding: 12px, so the six columns' headings and figures fit the 680px section (T10, P9). */
const CELL_X = "px-3"

/**
 * The narrowest section the table draws whole in, the sum of those columns. A narrower section (a phone, and the main
 * column beside the action card from lg until it reaches this) shows the phone cards instead, by a container query
 * on the section, so no column is ever cut. Literal in the classes below for Tailwind.
 */
export const POSITIONS_TABLE_MIN_PX = 674
const TABLE_VIEW_CLASS = "hidden [@container_(min-width:674px)]:block"
const CARDS_VIEW_CLASS = "space-y-4 [@container_(min-width:674px)]:hidden"

const HEADER_ROW_CLASS = cn(TABLE_HEADER_ROW_CLASS, "[&>th]:whitespace-normal [&>th]:leading-4")

/** A column's share of the table's width. */
const columnShare = (px: number) => `${((px / POSITIONS_TABLE_MIN_PX) * 100).toFixed(3)}%`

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
  // A guest's one connect line is in the hero above; the table stays empty rather than repeating it.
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
          <table className="w-full min-w-[674px] table-fixed border-separate border-spacing-0 text-[13px]">
            <colgroup>
              {POSITION_COLUMN_MIN_PX.map((px, index) => (
                <col
                  key={index}
                  className={index === 0 ? "hidden sm:table-column" : undefined}
                  style={{ width: columnShare(px) }}
                />
              ))}
            </colgroup>
            <thead>
              {/* A longer translation of a heading wraps inside the 40px strip rather than running into the next. */}
              <tr className={HEADER_ROW_CLASS}>
                <th className={TABLE_INDEX_HEADER}>#</th>
                <th className={cn(TABLE_HEADER_CELL_CLASS, CELL_X)}>
                  {header("Covered reserve", "The Hub asset and eligible Spokes this stake protects.")}
                </th>
                <th className={cn(TABLE_HEADER_CELL_CLASS, CELL_X, "text-right")}>
                  {header("Staked", "Your staked assets, including any stake in cooldown.")}
                </th>
                <th className={cn(TABLE_HEADER_CELL_CLASS, CELL_X, "text-right")}>
                  {header("In cooldown", "Your stake in an active cooldown or unstake window. It remains slashable.")}
                </th>
                <th className={cn(TABLE_HEADER_CELL_CLASS, CELL_X, "text-right")}>
                  {header("Rewards", "Rewards you can claim now, read from the contracts.")}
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
                rows.map((entry, index) => (
                  <UmbrellaPositionRow
                    key={entry.id}
                    entry={entry}
                    index={index}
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
          // A guest's phone shows no empty gray box: the hero's connect line above already says it.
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

/**
 * A position on a phone: the table's row as a card, its figures alone. Its actions are the page's one bottom bar, Stake
 * and Manage (S7-118): Claim lives in Manage, so no button repeats.
 */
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
  const price = Number(market.priceUsd8) / 1e8
  const status = cooldownStatus(position)
  const cooling = status === "cooling" || status === "ready" ? position.cooldownAssets : 0n
  return (
    <MarketMobileCard onClick={() => onSelectMarket(entry.id)}>
      {/* The table's row on a phone, on the same scale: the shared asset cell (DS1). */}
      <MarketMobileCardHeader
        identity={
          <AssetCell
            icon={<TokenIcon symbol={market.symbol} size="md" />}
            name={`${market.symbol} ${t("reserve")}`}
            caption={reserveCaption(market.assetName)}
          />
        }
        metric={
          <>
            <div className={TABLE_CELL_NUMERIC_CLASS}>{masked(formatPct(market.rewardApr))}</div>
            <div className={TABLE_CAPTION_CLASS}>{t("Reward APY")}</div>
          </>
        }
      />
      <MarketMobileStatList>
        <MarketMobileStatRow
          label={t("Staked")}
          value={masked(tokenFigure(position.staked, market.decimals, market.symbol))}
          valueClassName={TABLE_CELL_NUMERIC_CLASS}
        />
        {/* The stake in cooldown or in its unstake window, as the table's column shows it. */}
        {cooling > 0n ? (
          <MarketMobileStatRow
            label={status === "ready" ? t("Ready to unstake") : t("In cooldown")}
            value={
              <Toned tone={status === "ready" ? "text-success" : "text-warning"}>
                {masked(formatUsd(assetAmount(cooling, market.decimals) * price))}
              </Toned>
            }
            valueClassName={TABLE_CELL_NUMERIC_CLASS}
          />
        ) : null}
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

/** A position in the table: its reserve, stake, cooldown and rewards, with Claim on hover. */
function UmbrellaPositionRow({
  entry,
  index,
  masked,
  onSelectMarket,
  onAction,
}: {
  entry: UmbrellaEntry
  index: number
  masked: (value: string) => string
  onSelectMarket: (id: string) => void
  onAction: SelectAction
}) {
  const { t } = useTranslation()
  const market = entry.market!
  const position = entry.position!
  const price = Number(market.priceUsd8) / 1e8
  const status = cooldownStatus(position)
  const cooling = status === "cooling" || status === "ready" ? position.cooldownAssets : 0n
  const claimable = rewardValueUsd(entry)
  return (
    <tr
      className={cn(TABLE_ROW_CLASS, "group cursor-pointer transition-colors")}
      onClick={() => onSelectMarket(entry.id)}
    >
      <td className={cn(TABLE_INDEX_BODY, TABLE_CELL_INDEX_CLASS, TABLE_ROW_HOVER_LEFT)}>{index + 1}</td>
      <td className={cn(TABLE_CELL_PADDING_CLASS, CELL_X, TABLE_ROW_HOVER_BG)}>
        {/* As wide as its column, so a long name ("GHO fundo de reserva") truncates instead of running under Staked. */}
        <button type="button" className="flex w-full min-w-0 max-w-full text-left" onClick={() => onSelectMarket(entry.id)}>
          {/* The reserve's reward APR under its name: the Rewards column holds dollars only, one unit per column. */}
          <AssetCell
            icon={<TokenIcon symbol={market.symbol} size="md" />}
            name={`${market.symbol} ${t("reserve")}`}
            caption={masked(t("{pct} APY").replace("{pct}", formatPct(market.rewardApr)))}
          />
        </button>
      </td>
      <td className={cn(TABLE_CELL_PADDING_CLASS, CELL_X, "text-right", TABLE_ROW_HOVER_BG)}>
        <div className="flex flex-col items-end">
          <span className={TABLE_CELL_NUMERIC_CLASS}>
            {masked(tokenFigure(position.staked, market.decimals, market.symbol))}
          </span>
          <span className={TABLE_CAPTION_CLASS}>
            {masked(formatUsd(assetAmount(position.staked, market.decimals) * price))}
          </span>
          {position.idle > 0n ? (
            <span className={TABLE_CAPTION_CLASS}>
              <Toned tone="text-warning">
                {t("{amount} not staked").replace(
                  "{amount}",
                  masked(tokenFigure(position.idle, market.decimals, market.symbol)),
                )}
              </Toned>
            </span>
          ) : null}
        </div>
      </td>
      <td className={cn(TABLE_CELL_PADDING_CLASS, CELL_X, "text-right", TABLE_ROW_HOVER_BG)}>
        <div className="flex flex-col items-end">
          <span className={TABLE_CELL_NUMERIC_CLASS}>
            <Toned tone={status === "cooling" ? "text-warning" : undefined}>
              {masked(formatUsd(assetAmount(cooling, market.decimals) * price))}
            </Toned>
          </span>
          {/* The same state the summary counts it under (AN-14): it read $1,000 under "In cooldown"
              while the summary had it as Ready to unstake. */}
          {status === "cooling" || status === "ready" ? (
            <span className={TABLE_CAPTION_CLASS}>
              <Toned tone={status === "ready" ? "text-success" : "text-warning"}>
                {status === "ready" ? t("Ready to unstake") : t("In cooldown")}
              </Toned>
            </span>
          ) : null}
        </div>
      </td>
      <td className={cn(TABLE_CELL_PADDING_CLASS, CELL_X, "text-right", TABLE_ROW_HOVER_BG)}>
        <span className={TABLE_CELL_NUMERIC_CLASS}>
          <Toned tone="text-success">{masked(formatUsd(claimable))}</Toned>
        </span>
      </td>
      <td className={cn("py-1.5 pr-5", TABLE_ROW_HOVER_RIGHT)} onClick={(event) => event.stopPropagation()}>
        <HoverActionGroup className="justify-end">
          <Button
            size="table"
            variant="table-secondary"
            // Below lg the pinned bar's Manage holds Claim: no second button in the row (run 7, 768px).
            className={cn(ROW_BUTTON_CLASS, "max-lg:hidden")}
            disabled={!position.rewards.some((reward) => reward.amount > 0n)}
            onClick={() => onAction(entry.id, "claim")}
          >
            {t("Claim")}
          </Button>
        </HoverActionGroup>
      </td>
    </tr>
  )
}
