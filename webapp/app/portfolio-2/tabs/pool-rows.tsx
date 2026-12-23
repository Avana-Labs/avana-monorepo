"use client"

import { memo } from "react"
import { useAmountDisplayPreferences } from "@/app/components/display-preferences"
import { TokenIcon } from "@/app/components/token-icon"
import { lpPairVisuals, supportRequestHref } from "@/app/dashboard/dashboard-wallet-tab"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { formatLtvPct } from "@/app/lib/borrow-market-rows"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { formatPercent } from "@/app/lib/format"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { formatLpPoolDetail, lpPoolLabel } from "@/app/lib/lend-system/market-labels"
import { readablePoolName } from "@/app/lib/pool-names"
import { sameValue } from "@/app/lib/same-value"
import type { DashboardWalletBalanceRow } from "@/app/lib/swap-system/wallet-balances"
import { PairIcon } from "../list-primitives"
import { AccountAction } from "./account-table"
import { LP_ACTION_PX, LpAssetCell, LpFigure, LpTable, LpTableRow, type LpTableColumn } from "./lp-table"
import { PhoneList, PhoneListRow, useIsPhone } from "./phone-list"
import { lpRangeKey, type WalletPoolFacts } from "./wallet-tab-model"

const MASK = "••••"
const DASH = "—"

/** An unpledged LP, its market's facts and, on the Borrow tab, what pledging it would let the wallet borrow. */
export type PoolEntry = { row: DashboardWalletBalanceRow; facts: WalletPoolFacts; borrowUsd?: number }

/**
 * The wallet's unpledged LPs with their Pledge buttons: the Wallet tab's Pools (Max LTV, risk premium, value) and the
 * Borrow tab's Available to pledge (value, and what each could borrow). A phone shows the pair and the one figure its
 * tab is about; the row opens Pledge.
 */
export function PoolsTable({
  entries,
  returnHref,
  showBorrow = false,
}: {
  entries: readonly PoolEntry[]
  returnHref: string
  /** The Borrow tab: each LP's borrow room in place of its risk premium. */
  showBorrow?: boolean
}) {
  const { t } = useTranslation()
  const phone = useIsPhone()
  const rows = entries.map((entry) => (
    <PoolRow key={entry.row.id} entry={entry} returnHref={returnHref} showBorrow={showBorrow} phone={phone} />
  ))
  if (phone)
    return (
      <PhoneList assetLabel={t("Pool")} figureLabel={showBorrow ? t("Can borrow") : t("Value")}>
        {rows}
      </PhoneList>
    )
  const columns: LpTableColumn[] = showBorrow
    ? [
        { id: "ltv", label: t("Max LTV"), px: 80 },
        { id: "value", label: t("Value"), px: 150 },
        { id: "borrow", label: t("Can borrow"), px: 130 },
      ]
    : [
        { id: "ltv", label: t("Max LTV"), px: 80 },
        { id: "premium", label: t("Risk premium"), px: 112 },
        { id: "value", label: t("Value"), px: 150 },
      ]
  return (
    <LpTable columns={columns} assetLabel={t("Pool")} actionPx={LP_ACTION_PX.chip}>
      {rows}
    </LpTable>
  )
}

/**
 * One unpledged LP (lp-row-final): its pair over its venue's logo and its pool's kind ("v3 · Full range", "80/20
 * weighted"), its figures, its value over its range status, then Pledge. Drawn again only when what it shows changed: a
 * wallet can hold 43 of these, and the page above them renders for every part that loads.
 */
const PoolRow = memo(function PoolRow({
  entry: { row, facts, borrowUsd },
  returnHref,
  showBorrow,
  phone,
}: {
  entry: PoolEntry
  returnHref: string
  showBorrow: boolean
  phone: boolean
}) {
  const { t } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const { exact, summary } = useCurrency()
  const m = (value: string) => (showDollarAmounts ? value : MASK)
  const name = readablePoolName(row.name)
  const visuals = lpPairVisuals({ ...row, name })
  const icon = visuals ? <PairIcon visuals={visuals} /> : <TokenIcon symbol={row.symbol} size="md" />
  const venue = facts.venue ?? ""
  // The range in plain words (#40): two "USDC / USDT" rows read apart by it. The Borrow tab's rows name it alike.
  const label = lpPoolLabel({ name: facts.marketName ?? name, venue, feeTier: facts.feeTier, range: lpRangeKey(facts.range) })
  // The pair alone (Josue, 5 Dec); screen readers still hear "LP" in the row's link.
  const linkName = `${label.pair} LP`
  const testId = "portfolio2-wallet-pool"

  // An LP NFT no Avana market accepts cannot be pledged: it says so and links to a support request for its pool.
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
        href={href}
        linkLabel={linkLabel}
        asset={<LpAssetCell icon={icon} pair={label.pair} venue={venue} detail={t("Not supported yet")} />}
        cells={[
          <LpFigure key="ltv" label={t("Max LTV")} value={DASH} />,
          <LpFigure key="premium" label={t("Risk premium")} value={DASH} />,
          <LpFigure key="value" label={t("Value")} value={DASH} />,
        ]}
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
  // Masked with the amounts, as the current Portfolio's LTV and risk premium cells are.
  const ltvCell = <LpFigure key="ltv" label={t("Max LTV")} value={facts.ltvPct != null ? m(formatLtvPct(facts.ltvPct)) : DASH} />
  const valueCell = <LpFigure key="value" label={t("Value")} value={value} caption={status} />
  return (
    <LpTableRow
      testId={testId}
      href={href}
      linkLabel={linkLabel}
      asset={<LpAssetCell icon={icon} pair={label.pair} venue={venue} detail={detail} />}
      cells={
        showBorrow
          ? [
              ltvCell,
              valueCell,
              // Less than Max LTV × value: the borrow form's Max, kept at a health factor of 1.10 (`pledgeBorrowUsd`).
              <LpFigure key="borrow" label={t("Can borrow")} value={borrow} caption={borrowUsd == null ? undefined : t("Safe max")} />,
            ]
          : [
              ltvCell,
              <LpFigure
                key="premium"
                label={t("Risk premium")}
                value={facts.riskPremiumBps != null ? m(formatPercent(facts.riskPremiumBps / 100)) : DASH}
              />,
              valueCell,
            ]
      }
      action={<AccountAction href={href} icon="pledge" label={t("Pledge")} primary />}
    />
  )
}, sameValue)
