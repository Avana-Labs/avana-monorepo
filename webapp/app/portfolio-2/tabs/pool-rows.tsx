"use client"

import { memo, useMemo } from "react"
import { useAmountDisplayPreferences } from "@/app/components/display-preferences"
import { TokenIcon } from "@/app/components/token-icon"
import { lpPairVisuals, supportRequestHref } from "@/app/dashboard/dashboard-wallet-tab"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { formatMaxLtvPct } from "@/app/lib/borrow-market-rows"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { formatNumber } from "@/app/lib/currency/format"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { formatLpPoolDetail, lpPoolLabel } from "@/app/lib/lend-system/market-labels"
import { useFirstScreenCount } from "@/app/lib/navigation/first-screen"
import { readablePoolName } from "@/app/lib/pool-names"
import { sameValue } from "@/app/lib/same-value"
import type { DashboardWalletBalanceRow } from "@/app/lib/swap-system/wallet-balances"
import { LIST_ROW_PX } from "../first-screen-layout"
import { PairIcon, StackedPairIcon } from "../list-primitives"
import { AccountAction } from "./account-table"
import { LP_ACTION_PX, LpAssetCell, LpFigure, LpTable, LpTableRow, type LpTableColumn } from "./lp-table"
import { PhoneList, PhoneListRow, useIsPhone } from "./phone-list"
import { lpRangeKey, type WalletPoolFacts } from "./wallet-tab-model"

const MASK = "••••"
const DASH = "—"

export type PoolEntry = { row: DashboardWalletBalanceRow; facts: WalletPoolFacts; borrowUsd?: number }

/** The wallet's unpledged LPs with their Pledge buttons: the Wallet tab's Pools (numbered; Max LTV over the risk premium, then the value; each pair's icons stacked as Activity's) and the Borrow tab's Available to pledge (value, and what each could borrow). */
export function PoolsTable({
  entries,
  returnHref,
  showBorrow = false,
  firstRows,
}: {
  entries: readonly PoolEntry[]
  returnHref: string
  showBorrow?: boolean
  firstRows?: number
}) {
  const { t } = useTranslation()
  const phone = useIsPhone()
  const drawn = useFirstScreenCount(entries.length, firstRows ?? entries.length)
  const toComePx = (entries.length - drawn) * LIST_ROW_PX
  const rows = entries.slice(0, drawn).map((entry, index) => (
    <PoolRow key={entry.row.id} entry={entry} index={index} returnHref={returnHref} showBorrow={showBorrow} phone={phone} />
  ))
  const columns = useMemo<LpTableColumn[]>(
    () =>
      showBorrow
        ? [
            { id: "ltv", label: t("Max LTV"), px: 76 },
            { id: "value", label: t("Value"), px: 110 },
            { id: "borrow", label: t("Can borrow"), px: 104 },
          ]
        : [
            { id: "ltv", label: t("LTV / Risk"), px: 104 },
            { id: "value", label: t("Value"), px: 110 },
          ],
    [showBorrow, t],
  )
  if (phone)
    return (
      <PhoneList assetLabel={t("Pool")} figureLabel={showBorrow ? t("Can borrow") : t("Value")}>
        {rows}
        {toComePx > 0 ? (
          <li aria-hidden data-testid="portfolio2-rows-to-come" style={{ height: toComePx, borderWidth: 0 }} />
        ) : null}
      </PhoneList>
    )
  return (
    <LpTable columns={columns} assetLabel={t("Pool")} actionPx={LP_ACTION_PX.chip} numbered={!showBorrow}>
      {rows}
      {toComePx > 0 ? (
        <tr aria-hidden data-testid="portfolio2-rows-to-come">
          <td colSpan={columns.length + (showBorrow ? 2 : 3)} className="p-0" style={{ height: toComePx }} />
        </tr>
      ) : null}
    </LpTable>
  )
}

const PoolRow = memo(function PoolRow({
  entry: { row, facts, borrowUsd },
  index,
  returnHref,
  showBorrow,
  phone,
}: {
  entry: PoolEntry
  index: number
  returnHref: string
  showBorrow: boolean
  phone: boolean
}) {
  const { t } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const { exact, summary } = useCurrency()
  const m = (value: string) => (showDollarAmounts ? value : MASK)
  const name = readablePoolName(row.name)
  const venue = facts.venue ?? ""
  const label = lpPoolLabel({ name: facts.marketName ?? name, venue, feeTier: facts.feeTier, range: lpRangeKey(facts.range) })
  // The icons of the pair as the row names it, in its order ("WBTC / tBTC" over a "tBTC-WBTC-500" id).
  const visuals = lpPairVisuals({ ...row, name: label.pair }) ?? lpPairVisuals({ ...row, name })
  const icon = visuals ? showBorrow ? <PairIcon visuals={visuals} /> : <StackedPairIcon visuals={visuals} /> : <TokenIcon symbol={row.symbol} size="md" />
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
      <LpTableRow
        testId={testId}
        index={index}
        href={href}
        linkLabel={linkLabel}
        asset={<LpAssetCell icon={icon} pair={label.pair} venue={venue} detail={t("Not supported yet")} />}
        cells={
          showBorrow
            ? [
                <LpFigure key="ltv" label={t("Max LTV")} value={DASH} />,
                <LpFigure key="value" label={t("Value")} value={DASH} />,
                <LpFigure key="borrow" label={t("Can borrow")} value={DASH} />,
              ]
            : [
                <LpFigure key="ltv" label={t("LTV / Risk")} value={DASH} />,
                <LpFigure key="value" label={t("Value")} value={DASH} />,
              ]
        }
        action={<AccountAction href={href} icon="" label={t("Request support")} />}
      />
    )
  }

  const status = facts.inRange === true ? t("In range") : facts.inRange === false ? t("Out of range") : undefined
  const href = actionPagePath("borrow", "supply", { market: facts.marketId, return: returnHref })
  const linkLabel = `${t("Pledge")} ${linkName}`
  const detail = formatLpPoolDetail(label.detail, t)
  // A failed or zero feed: the LP's value is unknown, never "$0.00".
  const value = row.priceUnavailable ? t("Price unavailable") : m(exact(row.valueUsd))
  const borrow = borrowUsd == null ? DASH : m(exact(borrowUsd))
  if (phone)
    return (
      <PhoneListRow
        testId={testId}
        href={href}
        linkLabel={linkLabel}
        icon={icon}
        title={label.pair}
        venue={venue}
        detail={detail}
        figure={showBorrow ? borrow : value}
        caption={showBorrow ? t("of {amount}").replace("{amount}", m(summary(row.valueUsd))) : status}
      />
    )
  const ltv = facts.ltvPct != null ? m(formatMaxLtvPct(facts.ltvPct, facts.liquidationThresholdPct ?? undefined)) : DASH
  const valueCell = <LpFigure key="value" label={t("Value")} value={value} caption={status} />
  return (
    <LpTableRow
      testId={testId}
      index={index}
      href={href}
      linkLabel={linkLabel}
      asset={<LpAssetCell icon={icon} pair={label.pair} venue={venue} detail={detail} />}
      cells={
        showBorrow
          ? [
              <LpFigure key="ltv" label={t("Max LTV")} value={ltv} />,
              valueCell,
              // Less than Max LTV × value: the borrow form's Max, kept at a health factor of 1.10 (`pledgeBorrowUsd`).
              <LpFigure key="borrow" label={t("Can borrow")} value={borrow} caption={borrowUsd == null ? undefined : t("Safe max")} />,
            ]
          : [
              // The collateral risk premium (its share of the borrow rate), named as the Borrow list names it.
              <LpFigure
                key="ltv"
                label={t("LTV / Risk")}
                value={ltv}
                caption={
                  facts.riskPremiumBps != null ? (
                    <span className="text-success">{m(`${t("Premium")} ${formatNumber(facts.riskPremiumBps / 100, { maximumFractionDigits: 2 })}%`)}</span>
                  ) : undefined
                }
              />,
              valueCell,
            ]
      }
      action={<AccountAction href={href} icon="pledge" label={t("Pledge")} primary />}
    />
  )
}, sameValue)
