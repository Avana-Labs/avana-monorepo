"use client"

import { memo, useMemo } from "react"
import { useAmountDisplayPreferences } from "@/app/components/display-preferences"
import { TokenIcon } from "@/app/components/token-icon"
import { PnlLine, lpPairVisuals, supportRequestHref } from "@/app/dashboard/dashboard-wallet-tab"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { formatMaxLtvPct } from "@/app/lib/borrow-market-rows"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { formatLpPoolDetail, lpPoolLabel } from "@/app/lib/lend-system/market-labels"
import { useFirstScreenCount } from "@/app/lib/navigation/first-screen"
import { readablePoolName } from "@/app/lib/pool-names"
import { sameValue } from "@/app/lib/same-value"
import type { DashboardWalletBalanceRow } from "@/app/lib/swap-system/wallet-balances"
import { LIST_ROW_PX } from "../first-screen-layout"
import { StackedPairIcon } from "../list-primitives"
import { AccountAction } from "./account-table"
import { LP_ACTION_PX, LpAssetCell, LpFigure, LpTable, LpTableRow, type LpTableColumn } from "./lp-table"
import { PhoneList, PhoneListRow, useIsPhone } from "./phone-list"
import { lpRangeKey, type WalletPoolFacts } from "./wallet-tab-model"

const MASK = "••••"
const DASH = "—"

export type PoolEntry = {
  row: DashboardWalletBalanceRow
  facts: WalletPoolFacts
  /** The LP's unit value at the start of the tokens' P/L period: its Value reads the move as the Tokens rows do. */
  unitBasis?: number
  /** The APY its risk premium adds to a borrow ("+0.47%", `collateralPremiumLabel`); null with no rate to add it to. */
  premiumLabel?: string | null
}

/** The P/L line under a value, in the Tokens and the Pools rows alike. */
export const WALLET_PNL_CLASS = "mt-0 text-[13px]"

/** The wallet's unpledged LPs with their Pledge buttons: the Wallet tab's Pools (numbered; Max LTV over the risk premium, then the value; each pair's icons stacked as Activity's). */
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
  const toComePx = (entries.length - drawn) * LIST_ROW_PX
  const rows = entries.slice(0, drawn).map((entry, index) => (
    <PoolRow key={entry.row.id} entry={entry} index={index} returnHref={returnHref} phone={phone} />
  ))
  const columns = useMemo<LpTableColumn[]>(
    () => [
      { id: "ltv", label: t("LTV / Risk"), px: 104 },
      { id: "value", label: t("Value"), px: 110 },
    ],
    [t],
  )
  if (phone)
    return (
      <PhoneList assetLabel={t("Pool")} figureLabel={t("Value")}>
        {rows}
        {toComePx > 0 ? (
          <li aria-hidden data-testid="portfolio2-rows-to-come" style={{ height: toComePx, borderWidth: 0 }} />
        ) : null}
      </PhoneList>
    )
  return (
    <LpTable columns={columns} assetLabel={t("Pool")} actionPx={LP_ACTION_PX.chip} numbered>
      {rows}
      {toComePx > 0 ? (
        <tr aria-hidden data-testid="portfolio2-rows-to-come">
          <td colSpan={columns.length + 3} className="p-0" style={{ height: toComePx }} />
        </tr>
      ) : null}
    </LpTable>
  )
}

const PoolRow = memo(function PoolRow({
  entry: { row, facts, unitBasis, premiumLabel },
  index,
  returnHref,
  phone,
}: {
  entry: PoolEntry
  index: number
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
      <LpTableRow
        testId={testId}
        index={index}
        href={href}
        linkLabel={linkLabel}
        asset={<LpAssetCell icon={icon} pair={label.pair} venue={venue} detail={t("Not supported yet")} />}
        cells={[
          <LpFigure key="ltv" label={t("LTV / Risk")} value={DASH} />,
          <LpFigure key="value" label={t("Value")} value={DASH} />,
        ]}
        action={<AccountAction href={href} icon="" label={t("Request support")} />}
      />
    )
  }

  const rangeStatus = facts.inRange === true ? t("In range") : facts.inRange === false ? t("Out of range") : undefined
  // Out of range says so (only the Value cell does); in range, the value's move as the Tokens rows read it.
  const status =
    facts.inRange !== false && unitBasis !== undefined && !row.priceUnavailable ? (
      <PnlLine row={row} priceUsdAtClaim={unitBasis} exact={exact} showBalance={showDollarAmounts} className={WALLET_PNL_CLASS} />
    ) : (
      rangeStatus
    )
  const href = actionPagePath("borrow", "supply", { market: facts.marketId, return: returnHref })
  const linkLabel = `${t("Pledge")} ${linkName}`
  const detail = formatLpPoolDetail(label.detail, t)
  // A failed or zero feed: the LP's value is unknown, never "$0.00".
  const value = row.priceUnavailable ? t("Price unavailable") : m(exact(row.valueUsd))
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
        figure={value}
        caption={status}
      />
    )
  const ltv = facts.ltvPct != null ? m(formatMaxLtvPct(facts.ltvPct, facts.liquidationThresholdPct ?? undefined)) : DASH
  return (
    <LpTableRow
      testId={testId}
      index={index}
      href={href}
      linkLabel={linkLabel}
      asset={<LpAssetCell icon={icon} pair={label.pair} venue={venue} detail={detail} />}
      cells={[
        // The collateral risk premium as the APY it adds to a borrow, the green "+X%" of the borrow rates.
        <LpFigure
          key="ltv"
          label={t("LTV / Risk")}
          value={ltv}
          caption={premiumLabel ? <span className="text-success">{m(premiumLabel)}</span> : undefined}
        />,
        // The change line fits itself, compact at full size ("▲ +$1.23M · 1.20%"), so it is never drawn smaller.
        <LpFigure key="value" label={t("Value")} value={value} caption={status} captionFits={typeof status !== "string"} />,
      ]}
      action={<AccountAction href={href} icon="pledge" label={t("Pledge")} primary />}
    />
  )
}, sameValue)
