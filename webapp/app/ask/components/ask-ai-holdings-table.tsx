"use client"

import { useMemo, type ReactNode } from "react"
import { ActionSheetLink } from "@/app/components/action-page/action-sheet-link"
import { RowMoreMenu } from "@/app/components/row-more-menu"
import { TokenIcon } from "@/app/components/token-icon"
import { toBorrowVisual } from "@/app/dashboard/dashboard-wallet-tab"
import { useLendSessionContextOptional } from "@/app/lib/avana-session/avana-sessions-context"
import { formatApy } from "@/app/lib/format"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { depositApyFigures } from "@/app/lib/lend-system/earn-apy"
import { LIST_ACTION_BUTTON, LIST_ACTIONS, LIST_MORE } from "@/app/lib/ui/market-list-table"
import { StackedPairIcon } from "@/app/portfolio-2/list-primitives"
import { AccountFigure, AccountTable, AccountTableRow, type AccountTableColumn } from "@/app/portfolio-2/tabs/account-table"
import { depositPremium } from "@/app/portfolio-2/tabs/earn-tab"
import { HoldingsFigure, HoldingsIdentity, HoldingsRow, HoldingsTable, type HoldingsColumn } from "@/app/portfolio-2/tabs/holdings-table"
import { useIsPhone } from "@/app/portfolio-2/tabs/phone-list"
import { activeLendMarketsBySymbol } from "@/app/portfolio-2/use-depositable-tokens"
import { useEarnRates } from "@/app/portfolio-2/use-earn-rates"
import { depositHref, type AskAIHoldingButton } from "../ask-ai-holding-links"
import type { AskAIResultRow } from "./ask-ai-financial-result-card"

/*
 * Ask AI's holdings card drawn as the Portfolio's holdings tables: Asset (its kind on the grey line), APY, Balance and
 * Value, then the row's own button from 1024, the one the Portfolio's row for that holding shows. Below 1024 the
 * button gives way and the whole row is its link; a phone gets the Wallet tab's phone table.
 */

const DASH = "\u2014"

/** One button's room (Swap, Pledge, Unstake, Repay), or a button and its ⋯ (Deposit, Borrow, Leverage), as the Portfolio's rows. */
const ONE_BUTTON_PX = { lg: 88, xl: 88 } as const
const BUTTON_AND_MENU_PX = { lg: 176, xl: 176 } as const

type HoldingFacts = {
  id: string
  icons?: string[]
  title: string
  /** A pool's two tokens, as the Portfolio names it ("AURA / WETH", never the pool's "80/20 AURA / WETH"). */
  pair?: [string, string]
  subtitle: string
  apy: string
  premium?: number
  balance: string
  value: string
  href?: string
  button?: AskAIHoldingButton
}

function useHoldingFacts(rows: readonly AskAIResultRow[]): { facts: HoldingFacts[]; reader: ReactNode } {
  const { t } = useTranslation()
  // A wallet token's Earn APY and Deposit, from the Earn markets at the Earn page's rates, as the Wallet tab reads them.
  const earnRates = useEarnRates(useLendSessionContextOptional()?.state.markets)
  const earnMarkets = useMemo(() => activeLendMarketsBySymbol(earnRates.markets), [earnRates.markets])
  const facts = rows.map((row): HoldingFacts => {
    const [name = "", type = "", apy = DASH, balance = DASH, value = ""] = row.cells
    const [head = "", ...rest] = type.split(" · ")
    // "Smart Leverage · WETH / wstETH" leads with its pair, its kind joining the grey line, as the Leverage tab's rows.
    const named = name.split(" · ")
    const pairName = named.at(-1) ?? name
    const [first, second] = row.icons ?? []
    const pair: [string, string] | undefined = first && second && pairName.includes("/") ? [first, second] : undefined
    const title = pair ? `${pair[0]} / ${pair[1]}` : pairName
    const kind = named.length > 1 ? named.slice(0, -1).join(" · ") : t(head)
    const base: HoldingFacts = {
      id: row.id,
      icons: row.icons,
      title,
      ...(pair ? { pair } : {}),
      subtitle: [kind, ...rest].join(" · "),
      apy,
      premium: row.premiums?.[2],
      balance,
      value,
      href: row.href,
      button: row.button,
    }
    const earn = row.walletToken ? earnMarkets.get(row.walletToken.toUpperCase()) : undefined
    if (!earn) return base
    // A token Earn takes is deposited from its row; its button still swaps.
    const rate = earnRates.ratesKnown && apy === DASH ? depositApyFigures(earn.market, earn.market.supplyApy * 100) : null
    return {
      ...base,
      href: depositHref(earn.slug),
      ...(rate ? { apy: formatApy(rate.baseApyPct), premium: rate.premiumApyPct } : {}),
    }
  })
  return { facts, reader: rows.some((row) => row.walletToken) ? earnRates.reader : null }
}

/** The row's token, or its pair as the Wallet tab's pools draw theirs; an empty slot keeps the names in line. */
function HoldingIcon({ symbols }: { symbols?: string[] }) {
  const [first, second] = symbols ?? []
  if (first && second) return <StackedPairIcon visuals={[toBorrowVisual(first), toBorrowVisual(second)]} />
  if (first) return <TokenIcon symbol={first} size="md" />
  return <span aria-hidden className="block size-8" />
}

/** The Portfolio's small grey row button, and its ⋯ menu where the Portfolio's row has one. */
function HoldingActions({ button }: { button: AskAIHoldingButton }) {
  const { t } = useTranslation()
  const menu = (button.menu ?? []).map((item) => ({
    label: item.suffix ? `${t(item.label)} ${item.suffix}` : t(item.label),
    icon: item.icon,
    href: item.href,
    ...(item.group ? { group: item.group } : {}),
  }))
  return (
    <div className={LIST_ACTIONS}>
      <ActionSheetLink href={button.href} className={LIST_ACTION_BUTTON} data-testid="ask-ai-holding-button">
        {t(button.label)}
      </ActionSheetLink>
      {menu.length ? (
        <RowMoreMenu
          items={menu}
          label={button.menuName ? t("Manage {name}").replace("{name}", button.menuName) : t("More actions")}
          product={button.product}
          className={LIST_MORE}
        />
      ) : null}
    </div>
  )
}

export function AskAIHoldingsTable({ rows }: { rows: readonly AskAIResultRow[] }) {
  const { t } = useTranslation()
  const phone = useIsPhone()
  const { facts, reader } = useHoldingFacts(rows)
  // Its own stacking layer: the name column pinned while the figures slide never paints over the composer below it.
  if (phone)
    return (
      <div className="isolate">
        {reader}
        <PhoneHoldings facts={facts} />
      </div>
    )
  const columns: HoldingsColumn[] = [
    { id: "apy", label: t("APY"), px: 72 },
    { id: "balance", label: t("Balance"), px: 140 },
    { id: "value", label: t("Value"), px: 124 },
  ]
  return (
    <div className="isolate">
      {reader}
      <HoldingsTable
        columns={columns}
        assetLabel={t("Asset")}
        testId="ask-ai-holdings"
        actionPx={facts.some((row) => row.button?.menu?.length) ? BUTTON_AND_MENU_PX : ONE_BUTTON_PX}
        actionLabel={t("Quick actions")}
      >
        {facts.map((row) => (
          <HoldingsRow
            key={row.id}
            testId="ask-ai-result-row"
            href={row.href}
            linkLabel={row.title}
            action={row.button ? <HoldingActions button={row.button} /> : null}
            identity={<HoldingsIdentity icon={<HoldingIcon symbols={row.icons} />} title={row.title} subtitle={row.subtitle} />}
            cells={[
              <HoldingsFigure key="apy" value={row.apy} caption={row.apy !== DASH && row.premium !== undefined ? depositPremium(row.premium) : undefined} />,
              <HoldingsFigure key="balance" value={row.balance} />,
              <HoldingsFigure key="value" value={row.value} cents />,
            ]}
          />
        ))}
      </HoldingsTable>
    </div>
  )
}

/** A phone's holdings: the Wallet tab's phone table, the value first and the rest beside it; each row opens its action, no buttons. */
function PhoneHoldings({ facts }: { facts: readonly HoldingFacts[] }) {
  const { t } = useTranslation()
  const columns: AccountTableColumn[] = [
    { id: "apy", label: t("APY"), kind: "compact", showFrom: "sm" },
    { id: "balance", label: t("Balance"), kind: "rate", showFrom: "sm", menuLabel: t("Balance") },
    { id: "value", label: t("Value"), kind: "metricWide", showFrom: "phone", menuLabel: t("Value") },
  ]
  return (
    <AccountTable columns={columns} assetLabel={t("Asset")} assetTakesSpare>
      {facts.map((row) => (
        <AccountTableRow
          key={row.id}
          testId="ask-ai-result-row"
          href={row.href}
          linkLabel={row.title}
          icon={<HoldingIcon symbols={row.icons} />}
          // A pool on a phone: its two tokens one above the other, whole, with no grey line under them (the name column is too narrow for both).
          title={
            row.pair ? (
              <span title={row.title} data-testid="ask-ai-holding-pair">
                <span className="block truncate">{row.pair[0]}</span>
                <span className="block truncate">{row.pair[1]}</span>
              </span>
            ) : (
              <span title={row.title}>{row.title}</span>
            )
          }
          subtitle={row.pair ? null : row.subtitle}
          cells={[
            <AccountFigure key="apy" value={row.apy} caption={row.apy !== DASH && row.premium !== undefined ? depositPremium(row.premium) : undefined} />,
            <AccountFigure key="balance" value={row.balance} />,
            // At the row's end, as the Wallet tab's phone value: whole beside the pinned name once the row has slid.
            <div key="value" className="text-end">
              <AccountFigure value={row.value} />
            </div>,
          ]}
        />
      ))}
    </AccountTable>
  )
}
