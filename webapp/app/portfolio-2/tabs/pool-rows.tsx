"use client"

import { memo, useMemo } from "react"
import { useAmountDisplayPreferences } from "@/app/components/display-preferences"
import { ActionSheetLink } from "@/app/components/action-page/action-sheet-link"
import { TokenIcon } from "@/app/components/token-icon"
import { PnlLine, lpPairVisuals, supportRequestHref, tokenPnl } from "@/app/dashboard/dashboard-wallet-tab"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { formatMaxLtvPct } from "@/app/lib/borrow-market-rows"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { formatLpPoolDetail, lpPoolLabel } from "@/app/lib/lend-system/market-labels"
import { useFirstScreenCount } from "@/app/lib/navigation/first-screen"
import { readablePoolName } from "@/app/lib/pool-names"
import { sameValue } from "@/app/lib/same-value"
import { LIST_ACTION_BUTTON } from "@/app/lib/ui/market-list-table"
import type { DashboardWalletBalanceRow } from "@/app/lib/swap-system/wallet-balances"
import { LIST_ROW_PX } from "../first-screen-layout"
import { StackedPairIcon } from "../list-primitives"
import {
  HoldingsChip,
  HoldingsFigure,
  HoldingsIdentity,
  HoldingsRow,
  HoldingsTable,
  PnlFigure,
  ViewAllButton,
  useFirstRows,
  type HoldingsColumn,
} from "./holdings-table"
import { PhoneList, PhoneListRow, useIsPhone } from "./phone-list"
import { lpRangeKey, type WalletPoolFacts } from "./wallet-tab-model"

const MASK = "••••"
const DASH = "—"

export type PoolEntry = {
  row: DashboardWalletBalanceRow
  facts: WalletPoolFacts
  /** The LP's unit value at the start of the tokens' P/L period: its Value reads the move as the Tokens rows do. */
  unitBasis?: number
}

/** The P/L line under a value, in the Tokens and the Pools rows alike. */
export const WALLET_PNL_CLASS = "mt-0 text-[13px]"

/** One small button's room at the row's end: Pledge, as the Tokens rows end on Swap. */
const POOL_ROW_ACTION_PX = { lg: 88, xl: 88 } as const

/** The wallet's unpledged LPs: from md Pool | Max LTV | Value | Unrealized P/L, each row opening its Pledge, the first five, then "View all pools"; a phone keeps its list. */
export function PoolsTable({
  entries,
  returnHref,
  firstRows,
}: {
  entries: readonly PoolEntry[]
  returnHref: string
  firstRows?: number
}) {
  const { t } = useTranslation()
  const phone = useIsPhone()
  const drawn = useFirstScreenCount(entries.length, firstRows ?? entries.length)
  const { shown, more, showAll } = useFirstRows(entries)
  const columns = useMemo<HoldingsColumn[]>(
    () => [
      { id: "ltv", label: t("Max LTV"), px: 96 },
      { id: "value", label: t("Value"), px: 148 },
      { id: "pnl", label: t("Unrealized P/L"), px: 128 },
    ],
    [t],
  )
  if (phone) {
    const toComePx = (entries.length - drawn) * LIST_ROW_PX
    return (
      <PhoneList assetLabel={t("Pool")} figureLabel={t("Value")}>
        {entries.slice(0, drawn).map((entry) => (
          <PoolRow key={entry.row.id} entry={entry} returnHref={returnHref} phone />
        ))}
        {toComePx > 0 ? (
          <li aria-hidden data-testid="portfolio2-rows-to-come" style={{ height: toComePx, borderWidth: 0 }} />
        ) : null}
      </PhoneList>
    )
  }
  return (
    <>
      <HoldingsTable
        columns={columns}
        assetLabel={t("Pool")}
        testId="portfolio2-wallet-pools"
        actionPx={POOL_ROW_ACTION_PX}
        actionLabel={t("Quick actions")}
      >
        {shown.map((entry) => (
          <PoolRow key={entry.row.id} entry={entry} returnHref={returnHref} phone={false} />
        ))}
      </HoldingsTable>
      {more ? <ViewAllButton label={t("View all pools")} onClick={showAll} /> : null}
    </>
  )
}

const PoolRow = memo(function PoolRow({
  entry: { row, facts, unitBasis },
  returnHref,
  phone,
}: {
  entry: PoolEntry
  returnHref: string
  phone: boolean
}) {
  const { t } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const { exact } = useCurrency()
  const m = (value: string) => (showDollarAmounts ? value : MASK)
  const name = readablePoolName(row.name)
  const venue = facts.venue ?? ""
  const label = lpPoolLabel({ name: facts.marketName ?? name, venue, feeTier: facts.feeTier, range: lpRangeKey(facts.range) })
  // The icons of the pair as the row names it, in its order ("WBTC / tBTC" over a "tBTC-WBTC-500" id).
  const visuals = lpPairVisuals({ ...row, name: label.pair }) ?? lpPairVisuals({ ...row, name })
  const icon = visuals ? <StackedPairIcon visuals={visuals} /> : <TokenIcon symbol={row.symbol} size="md" />
  const linkName = `${label.pair} LP`
  const testId = "portfolio2-wallet-pool"

  if (row.unsupportedLp) {
    const href = supportRequestHref(row)
    const linkLabel = `${t("Request support")} ${linkName}`
    if (phone)
      return (
        <PhoneListRow
          testId={testId}
          href={href}
          linkLabel={linkLabel}
          icon={icon}
          title={label.pair}
          venue={venue}
          detail={t("Not supported yet")}
          figure={DASH}
          caption={t("Request support")}
        />
      )
    return (
      <HoldingsRow
        testId={testId}
        href={href}
        linkLabel={linkLabel}
        identity={<HoldingsIdentity icon={icon} title={label.pair} subtitle={t("Not supported yet")} />}
        cells={[
          <HoldingsFigure key="ltv" value={DASH} />,
          <HoldingsFigure key="value" value={DASH} />,
          <HoldingsFigure key="pnl" value={DASH} />,
        ]}
      />
    )
  }

  const rangeStatus = facts.inRange === true ? t("In range") : facts.inRange === false ? t("Out of range") : undefined
  const href = actionPagePath("borrow", "supply", { market: facts.marketId, return: returnHref })
  const linkLabel = `${t("Pledge")} ${linkName}`
  const detail = formatLpPoolDetail(label.detail, t)
  // A failed or zero feed: the LP's value is unknown, never "$0.00".
  const value = row.priceUnavailable ? t("Price unavailable") : m(exact(row.valueUsd))
  if (phone) {
    // Out of range says so (only the Value cell does); in range, the value's move as the Tokens rows read it, or nothing
    // while there is no move to read (never "In range" where the move goes).
    const status =
      facts.inRange !== false && unitBasis !== undefined && !row.priceUnavailable ? (
        <PnlLine row={row} priceUsdAtClaim={unitBasis} exact={exact} showBalance={showDollarAmounts} className={WALLET_PNL_CLASS} />
      ) : facts.inRange === false ? (
        rangeStatus
      ) : undefined
    return (
      <PhoneListRow
        testId={testId}
        href={href}
        linkLabel={linkLabel}
        icon={icon}
        title={label.pair}
        venue={venue}
        detail={detail}
        figure={value}
        figureCents={!row.priceUnavailable}
        caption={status}
      />
    )
  }
  const ltv = facts.ltvPct != null ? m(formatMaxLtvPct(facts.ltvPct, facts.liquidationThresholdPct ?? undefined)) : DASH
  // In range, the value's move as the Tokens rows read it ("—" while there is none to read); out of range, the range says so.
  const pnl = facts.inRange !== false && !row.priceUnavailable ? tokenPnl(row, unitBasis) : null
  return (
    <HoldingsRow
      testId={testId}
      href={href}
      linkLabel={linkLabel}
      action={
        // The small grey button Earn's rows and For you use: a wallet LP is pledged, then its fees are collected there.
        <ActionSheetLink href={href} className={LIST_ACTION_BUTTON}>
          {t("Pledge")}
        </ActionSheetLink>
      }
      identity={<HoldingsIdentity icon={icon} title={label.pair} subtitle={detail} />}
      cells={[
        <HoldingsFigure key="ltv" value={ltv} />,
        row.priceUnavailable ? (
          <HoldingsFigure key="value" value={value} toneClassName="text-muted-foreground" />
        ) : (
          <HoldingsFigure key="value" value={value} cents />
        ),
        facts.inRange === false && rangeStatus ? (
          <HoldingsChip key="pnl" tone="warning">
            {rangeStatus}
          </HoldingsChip>
        ) : (
          <PnlFigure key="pnl" pnl={pnl} exact={exact} masked={!showDollarAmounts} />
        ),
      ]}
    />
  )
}, sameValue)
