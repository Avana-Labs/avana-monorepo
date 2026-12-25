"use client"

import { memo, useMemo } from "react"
import { useAmountDisplayPreferences } from "@/app/components/display-preferences"
import { TokenIcon } from "@/app/components/token-icon"
import { lpPairVisuals, supportRequestHref } from "@/app/dashboard/dashboard-wallet-tab"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { formatLtvPct } from "@/app/lib/borrow-market-rows"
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

/** An unpledged LP, its market's facts and, on the Borrow tab, what pledging it would let the wallet borrow. */
export type PoolEntry = { row: DashboardWalletBalanceRow; facts: WalletPoolFacts; borrowUsd?: number }

/**
 * The wallet's unpledged LPs with their Pledge buttons: the Wallet tab's Pools (numbered; LTV over the risk premium in
 * bps, then the value; each pair's icons stacked as Activity's) and the
 * Borrow tab's Available to pledge (value, and what each could borrow). A phone shows the pair and the one figure its
 * tab is about; the row opens Pledge.
 */
export function PoolsTable({
  entries,
  returnHref,
  showBorrow = false,
  firstRows,
}: {
  entries: readonly PoolEntry[]
  returnHref: string
  /** The Borrow tab: each LP's borrow room in place of its risk premium. */
  showBorrow?: boolean
  /** The rows a click's first frame draws (those the window shows); every row at once when not given. */
  firstRows?: number
}) {
  const { t } = useTranslation()
  const phone = useIsPhone()
  const drawn = useFirstScreenCount(entries.length, firstRows ?? entries.length)
  // The room of the rows that follow the first frame, so the page is its full length from the start.
  const toComePx = (entries.length - drawn) * LIST_ROW_PX
  const rows = entries.slice(0, drawn).map((entry, index) => (
    <PoolRow key={entry.row.id} entry={entry} index={index} returnHref={returnHref} showBorrow={showBorrow} phone={phone} />
  ))
  // The same columns from one draw to the next: every row reads them, and new ones drew all the rows again.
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

/**
 * One unpledged LP (lp-row-final): its pair over its venue's logo and its pool's kind ("v3 · Full range", "80/20
 * weighted"), its figures, its value over its range status, then Pledge. Drawn again only when what it shows changed: a
 * wallet can hold 43 of these, and the page above them renders for every part that loads.
 */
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
  const visuals = lpPairVisuals({ ...row, name })
  const icon = visuals ? showBorrow ? <PairIcon visuals={visuals} /> : <StackedPairIcon visuals={visuals} /> : <TokenIcon symbol={row.symbol} size="md" />
  const venue = facts.venue ?? ""
  // The range in plain words (#40): two "USDC / USDT" rows read apart by it. The Borrow tab's rows name it alike.
  const label = lpPoolLabel({ name: facts.marketName ?? name, venue, feeTier: facts.feeTier, range: lpRangeKey(facts.range) })
  // The pair alone; screen readers still hear "LP" in the row's link.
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
  // Masked with the amounts, as the current Portfolio's LTV and risk premium cells are.
  const ltv = facts.ltvPct != null ? m(formatLtvPct(facts.ltvPct)) : DASH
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
              // The premium in basis points of the borrow rate, green under the LTV (never "10%").
              <LpFigure
                key="ltv"
                label={t("LTV / Risk")}
                value={ltv}
                caption={
                  facts.riskPremiumBps != null ? (
                    <span className="text-success">{m(`${formatNumber(facts.riskPremiumBps, { maximumFractionDigits: 0 })} bps`)}</span>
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
