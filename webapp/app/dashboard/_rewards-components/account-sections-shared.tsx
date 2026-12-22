"use client"

import { TableHeaderHint } from "@/app/components/table-header-hint"
import { Suspense, useMemo, type ReactNode } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Skeleton } from "@/components/ui/skeleton"
import { ActionIcon } from "@/app/components/action-icon"
import { Button } from "@/components/ui/button"
import { TokenIcon } from "@/app/components/token-icon"
import { DesktopTableSurface, HoverActionGroup, ScrollableTable } from "@/app/components/market-table-primitives"
import { useAmountDisplayPreferences } from "@/app/components/display-preferences"
import {} from "@/app/components/market-card-primitives"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { buildDashboardWalletBalanceRows } from "@/app/lib/swap-system/wallet-balances"
import { useConvexProductWalletBalances } from "@/app/lib/swap-system/use-convex-wallet-balances"
import type { UserAssetBalance } from "@/app/lib/swap-system"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import {
  DASHBOARD_TABLE_REFERENCE_PX,
  TABLE_ACTION_BUTTON,
  TABLE_BODY_ROW,
  TABLE_CELL_NUMERIC,
  TABLE_CELL_PADDING,
  TABLE_CELL_PADDING_TRAILING,
  TABLE_CELL_PRIMARY,
  TABLE_CELL_SECONDARY,
  TABLE_HEADER_CELL,
  TABLE_HEADER_ROW,
  TABLE_ROW_HOVER_BG,
  TABLE_ROW_HOVER_RIGHT,
  formatTableHeaderLabel,
  tableColumnLayout,
  tableStickyCell,
} from "@/app/lib/ui/table-row-hover"
import { cn } from "@/lib/utils"
import { TokenTickerPriceLabel } from "@/app/lib/ui/token-ticker-price-label"
import { DashboardLoading } from "@/app/components/dashboard-loading"
import { formatTokenAmount, fixedDigits } from "@/app/lib/format"
import { formatTokenDisplaySymbol } from "@/app/lib/token-icons"
import { NAV_FORWARD } from "@/app/components/page-transition"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { defaultLoopDebtMarket } from "@/app/lib/loop-system/data"
import { resolveLoopMarketDisplayMaxLeverage } from "@/app/lib/loop-system/leverage-limits"
import { loopMarketHref } from "@/app/lib/loop-system/read-model"
import type { LoopMarket, LoopPosition } from "@/app/lib/loop-system/types"
import type { SandboxLoopAvailableBalance } from "@/app/lib/sandbox-mode/wallet-balances"
import { LoopPairedTokenIcons, loopCollateralSymbol } from "@/app/dashboard/loop-collateral-table"

export function AccountPositionsLoading({ onRetry }: { onRetry: () => void }) {
  return (
    <DashboardLoading onRetry={onRetry}>
      <div className="space-y-4">
        <Skeleton className="h-9 w-40" />
        <Skeleton className="h-24 w-full rounded-2xl" />
        <Skeleton className="h-28 w-full rounded-2xl" />
      </div>
    </DashboardLoading>
  )
}

const formatAvailableAmount = (value: number, symbol: string) => formatTokenAmount(value, symbol, { display: true })

/** Per-row CTA for an available balance (e.g. Deposit on Lend). */
type AvailableRowAction = {
  /** ActionIcon label, e.g. "deposit". */
  icon: string
  /** Already-translated button text. */
  label: string
  href: (row: { assetId: string; symbol: string }) => string
}

function AvailableActionButton({ href, label, icon }: { href: string; label: string; icon: string }) {
  return (
    <HoverActionGroup className="gap-2">
      <Button asChild size="table" variant="table-primary" className={TABLE_ACTION_BUTTON}>
        <Link href={href}>
          <ActionIcon label={icon} />
          {label}
        </Link>
      </Button>
    </HoverActionGroup>
  )
}

const AVAILABLE_LAYOUT = tableColumnLayout(["identityCompact", "metric"], {
  referenceWidth: DASHBOARD_TABLE_REFERENCE_PX,
})
const AVAILABLE_WITH_ACTION_LAYOUT = tableColumnLayout(["identityCompact", "metric", "actionCompact"], {
  referenceWidth: DASHBOARD_TABLE_REFERENCE_PX,
})
const MASK = "••••"

/**
 * Idle "available to use" funds for a product — the buckets that were moved off the
 * Wallet tab (which now shows only unallocated funds). Rendering them here keeps the
 * money visible on the product it belongs to, and lets the global Net Value reconcile
 * with the per-tab totals. Renders nothing when the wallet has no such balance.
 */
export function ProductAvailableCard({
  walletId,
  sourceTypes,
  allowedAssetIds,
  title,
  action,
}: {
  walletId: string
  sourceTypes: ReadonlyArray<UserAssetBalance["sourceType"]>
  /** Optional product catalog filter for shared wallet rows. */
  allowedAssetIds?: ReadonlySet<string>
  /** Already-translated heading (translate at the call site so i18n parity can see the key). */
  title: string
  /** Optional per-row CTA (e.g. Deposit). */
  action?: AvailableRowAction
}) {
  const { t } = useTranslation()
  const { exact } = useCurrency()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const priceFor = useCanonicalPriceFor()
  const balances = useConvexProductWalletBalances(walletId)
  // Do not invoke buildDashboardWalletBalanceRows without an explicit result: its
  // default is a test fixture, and a loading Convex query must never render demo money.
  if (balances === undefined) return null
  const allow = new Set(sourceTypes)
  const matchingRows = buildDashboardWalletBalanceRows({ walletId, balances, priceFor }).filter(
    (row) => allow.has(row.sourceType) && (!allowedAssetIds || allowedAssetIds.has(row.assetId)),
  )
  // Prefer canonical unallocated wallet rows when a legacy product-available row for
  // the same asset still exists. This prevents one balance from appearing twice and
  // prevents stale product buckets from masking the real wallet amount.
  const canonicalAssetIds = new Set(matchingRows.filter((row) => row.sourceType === "wallet").map((row) => row.assetId))
  const rows = matchingRows.filter((row) => row.sourceType === "wallet" || !canonicalAssetIds.has(row.assetId))
  if (rows.length === 0) return null
  const total = rows.reduce((sum, row) => sum + row.valueUsd, 0)
  const m = (value: string) => (showDollarAmounts ? value : MASK)

  return (
    <section className="min-w-0 space-y-3">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-[18px] font-medium tracking-tight text-foreground md:text-[20px]">{title}</h3>
        <span className="font-data text-[15px] tabular-nums text-foreground">{m(exact(total))}</span>
      </div>

      <DesktopTableSurface className="!rounded-none">
        <ScrollableTable layout={action ? AVAILABLE_WITH_ACTION_LAYOUT : AVAILABLE_LAYOUT}>
          <thead>
            <tr className={TABLE_HEADER_ROW}>
              <th className={cn(TABLE_HEADER_CELL, "pl-6 pr-4", tableStickyCell("header"))}>
                <TableHeaderHint hint={t("A token in your wallet you can put to work here.")}>
                  {formatTableHeaderLabel(t("Asset"))}
                </TableHeaderHint>
              </th>
              <th className={cn(TABLE_HEADER_CELL, action ? "px-4" : "px-4 pr-5")}>
                <TableHeaderHint hint={t("Your wallet balance of this token, ready to use.")}>
                  {formatTableHeaderLabel(t("Available"))}
                </TableHeaderHint>
              </th>
              {action ? (
                <th className={cn(TABLE_HEADER_CELL, "px-4 pr-5 text-right")}>
                  <span className="sr-only">{action.label}</span>
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody className="divide-y divide-border dark:divide-white/6">
            {rows.map((row) => (
              <tr key={row.id} className={`${TABLE_BODY_ROW} group`}>
                <td className={cn(TABLE_CELL_PADDING, "pl-6", tableStickyCell("body"))}>
                  <div className="flex min-w-0 items-center gap-3">
                    <TokenIcon symbol={row.symbol} size="table" />
                    <div className="min-w-0">
                      <div className={cn("truncate", TABLE_CELL_PRIMARY)}>{row.name}</div>
                      <div className={cn("truncate tabular-nums", TABLE_CELL_SECONDARY)}>
                        <TokenTickerPriceLabel symbol={row.symbol} />
                      </div>
                    </div>
                  </div>
                </td>
                <td className={cn(action ? TABLE_CELL_PADDING : TABLE_CELL_PADDING_TRAILING, TABLE_ROW_HOVER_BG)}>
                  <div className={TABLE_CELL_NUMERIC}>{m(formatAvailableAmount(row.amount, row.symbol))}</div>
                  <div className={cn(TABLE_CELL_SECONDARY, "tabular-nums")}>{m(exact(row.valueUsd))}</div>
                </td>
                {action ? (
                  <td className={cn(TABLE_CELL_PADDING_TRAILING, "text-right", TABLE_ROW_HOVER_RIGHT)}>
                    <AvailableActionButton href={action.href(row)} label={action.label} icon={action.icon} />
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </ScrollableTable>
      </DesktopTableSurface>
    </section>
  )
}

const LOOP_AVAILABLE_LAYOUT = tableColumnLayout(
  [
    "identityCompact", // Supply X / Borrow Y
    "metric", // Available
    "compact", // Max APY + max leverage
    "actionCompact", // Loop
  ],
  { referenceWidth: DASHBOARD_TABLE_REFERENCE_PX },
)

export type LoopAvailableMarketRow = {
  market: LoopMarket
  /** Collateral-token quantity; null for pledged LP positions, which are valued in USD only. */
  amount: number | null
  valueUsd: number
  /** The pledged position to loop, when the row stands for exactly one. */
  positionId?: string
}

/**
 * What the wallet can loop, by Loop market:
 * - Sandbox: the engine's Loop-available buckets (equity set aside when a loop was reduced or closed), each in the
 *   market it names, or the first market looping its token.
 * - Chain modes: pledged LP positions in a Loop pool that carry no debt yet, in the market of the debt a loop of
 *   them would borrow (the Loop action page's pick).
 */
export function buildLoopAvailableMarketRows({
  sandboxBalances = [],
  positions = [],
  markets,
  priceFor,
}: {
  sandboxBalances?: readonly SandboxLoopAvailableBalance[]
  positions?: readonly LoopPosition[]
  markets: readonly LoopMarket[]
  priceFor?: (symbol: string) => number | undefined
}): LoopAvailableMarketRow[] {
  const order = new Map(markets.map((market, index) => [market.id, index]))
  const grouped = new Map<
    string,
    { market: LoopMarket; amount: number | null; valueUsd: number; positionIds: string[] }
  >()
  const add = (market: LoopMarket, amount: number | null, valueUsd: number, positionId?: string) => {
    const existing = grouped.get(market.id)
    const amounts = [existing?.amount ?? null, amount].filter((value): value is number => value != null)
    grouped.set(market.id, {
      market,
      amount: amounts.length > 0 ? amounts.reduce((sum, value) => sum + value, 0) : null,
      valueUsd: (existing?.valueUsd ?? 0) + valueUsd,
      positionIds: [...(existing?.positionIds ?? []), ...(positionId ? [positionId] : [])],
    })
  }

  // A pool the wallet already loops is managed from its loop row, not opened again: a few dollars an
  // old deleverage left in its bucket listed USDC/GHO as "Available to loop" beside the open loop.
  const loopedPools = new Set(
    positions.filter((position) => position.debtValueUsd > 0).map((position) => position.marketSlug.toLowerCase()),
  )
  for (const balance of sandboxBalances) {
    const slug = balance.marketId?.toLowerCase()
    const asset = balance.assetId.trim().toLowerCase()
    const market =
      (slug ? markets.find((candidate) => candidate.poolSlug.toLowerCase() === slug) : undefined) ??
      markets.find((candidate) => loopCollateralSymbol(candidate).toLowerCase() === asset)
    if (!market || loopedPools.has(market.poolSlug.toLowerCase())) continue
    const symbol = loopCollateralSymbol(market)
    const collateralToken = market.token0.symbol === symbol ? market.token0 : market.token1
    const livePrice = priceFor?.(symbol)
    const priceUsd =
      livePrice !== undefined && Number.isFinite(livePrice) && livePrice > 0
        ? livePrice
        : (collateralToken.priceUsd ?? 0)
    const hasStoredValue = Number.isFinite(balance.valueUsd) && balance.valueUsd > 0
    const valueUsd = hasStoredValue ? balance.valueUsd : Math.max(0, balance.amount * priceUsd)
    // Older buckets stored USD in the amount: the token quantity is derived from the value when a price is known.
    const amount = priceUsd > 0 ? valueUsd / priceUsd : balance.amount
    if (!(valueUsd > 0)) continue
    add(market, amount, valueUsd)
  }

  for (const position of positions) {
    if (position.debtValueUsd > 0 || !(position.collateralValueUsd > 0)) continue
    const market = defaultLoopDebtMarket(markets.filter((candidate) => candidate.poolSlug === position.marketSlug))
    if (!market) continue
    add(market, null, position.collateralValueUsd, position.id)
  }

  return [...grouped.values()]
    .sort((left, right) => (order.get(left.market.id) ?? 0) - (order.get(right.market.id) ?? 0))
    .map(({ positionIds, ...row }) => (positionIds.length === 1 ? { ...row, positionId: positionIds[0] } : row))
}

/** Market-scoped available funds for the Dashboard's Loop tab: what the wallet can loop, by Loop market. */
export function LoopAvailableMarketsCard({
  rows,
  title,
  returnHref,
}: {
  /** Undefined while loading. */
  rows: readonly LoopAvailableMarketRow[] | undefined
  title: string
  returnHref?: string
}) {
  const { t } = useTranslation()
  const router = useRouter()
  const { exact } = useCurrency()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const total = useMemo(() => (rows ?? []).reduce((sum, row) => sum + row.valueUsd, 0), [rows])

  if (rows === undefined || rows.length === 0) return null

  const m = (value: string) => (showDollarAmounts ? value : MASK)
  const open = (market: LoopMarket) => router.push(loopMarketHref(market), { transitionTypes: [NAV_FORWARD] })

  return (
    <section className="min-w-0 space-y-3">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-[18px] font-medium tracking-tight text-foreground md:text-[20px]">{title}</h3>
        <span className="font-data text-[15px] tabular-nums text-foreground">{m(exact(total))}</span>
      </div>

      <DesktopTableSurface className="!rounded-none">
        <ScrollableTable layout={LOOP_AVAILABLE_LAYOUT}>
          <thead>
            <tr className={TABLE_HEADER_ROW}>
              <th className={cn(TABLE_HEADER_CELL, "pl-6 pr-4", tableStickyCell("header"))}>
                <TableHeaderHint
                  hint={t("The collateral you supply and the asset you borrow against it to build leverage.")}
                >
                  {formatTableHeaderLabel(t("Loop"))}
                </TableHeaderHint>
              </th>
              <th className={cn(TABLE_HEADER_CELL, "px-4")}>
                <TableHeaderHint hint={t("Your wallet balance of this token, ready to use.")}>
                  {formatTableHeaderLabel(t("Available"))}
                </TableHeaderHint>
              </th>
              <th className={cn(TABLE_HEADER_CELL, "px-4")}>
                <TableHeaderHint hint={t("Estimated net yield at maximum leverage, after borrow costs.")}>
                  {formatTableHeaderLabel(t("APY"))}
                </TableHeaderHint>
              </th>
              <th className={cn(TABLE_HEADER_CELL, "px-4 pr-5 text-right")}>
                <span className="sr-only">{t("Loop")}</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border dark:divide-white/6">
            {rows.map((row) => {
              const collateral = loopCollateralSymbol(row.market)
              const params: Record<string, string> = { market: row.market.id }
              if (row.positionId) params.position = row.positionId
              if (returnHref) params.return = returnHref
              return (
                <tr
                  key={row.market.id}
                  className={`${TABLE_BODY_ROW} group cursor-pointer transition-colors`}
                  role="link"
                  tabIndex={0}
                  aria-label={`${t("Open market")}: ${row.market.pairLabel} / ${row.market.debt.symbol}`}
                  onClick={() => open(row.market)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault()
                      open(row.market)
                    }
                  }}
                >
                  <td className={cn(TABLE_CELL_PADDING, "pl-6", tableStickyCell("body"))}>
                    {/* Same identity as the Loop markets: what you supply over what you borrow. */}
                    <div className="flex min-w-0 items-center gap-3">
                      <LoopPairedTokenIcons collateralSymbol={collateral} borrowSymbol={row.market.debt.symbol} />
                      <div className="min-w-0">
                        <div className={cn("truncate", TABLE_CELL_PRIMARY)}>
                          {t("Supply")}{" "}
                          {row.amount == null ? row.market.pairLabel : formatTokenDisplaySymbol(collateral)}
                        </div>
                        <div className={cn("truncate", TABLE_CELL_SECONDARY)}>
                          {t("Borrow")} {formatTokenDisplaySymbol(row.market.debt.symbol)}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className={cn(TABLE_CELL_PADDING, TABLE_ROW_HOVER_BG)}>
                    {row.amount == null ? (
                      <div className={TABLE_CELL_NUMERIC}>{m(exact(row.valueUsd))}</div>
                    ) : (
                      <>
                        <div className={TABLE_CELL_NUMERIC}>
                          {m(formatAvailableAmount(row.amount, formatTokenDisplaySymbol(collateral)))}
                        </div>
                        <div className={cn(TABLE_CELL_SECONDARY, "tabular-nums")}>{m(exact(row.valueUsd))}</div>
                      </>
                    )}
                  </td>
                  <td className={cn(TABLE_CELL_PADDING, TABLE_ROW_HOVER_BG)}>
                    <div className={TABLE_CELL_NUMERIC}>{fixedDigits((row.market.netApyAtMax * 100), 2)}%</div>
                    <div className={cn(TABLE_CELL_SECONDARY, "tabular-nums")}>
                      {t("Max {value}x").replace(
                        "{value}",
                        fixedDigits(resolveLoopMarketDisplayMaxLeverage(row.market.maxLeverage), 2),
                      )}
                    </div>
                  </td>
                  <td className={cn(TABLE_CELL_PADDING_TRAILING, "text-right", TABLE_ROW_HOVER_RIGHT)}>
                    {/* A labeled pill, not the row-open arrow: this starts a loop, it doesn't open the market. */}
                    <HoverActionGroup className="gap-2">
                      <Button asChild size="table" variant="table-primary" className={TABLE_ACTION_BUTTON}>
                        <Link
                          href={actionPagePath("loop", "loop", params)}
                          transitionTypes={[NAV_FORWARD]}
                          onClick={(event) => event.stopPropagation()}
                        >
                          <ActionIcon label="loop" />
                          {t("Loop")}
                        </Link>
                      </Button>
                    </HoverActionGroup>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </ScrollableTable>
      </DesktopTableSurface>
    </section>
  )
}

const ACCOUNT_MODULE_FALLBACK_HEIGHT = {
  borrow: "h-[520px]",
  loop: "h-[560px]",
} as const

export function AccountModuleBoundary({
  children,
  product,
}: {
  children: ReactNode
  product: keyof typeof ACCOUNT_MODULE_FALLBACK_HEIGHT
}) {
  return (
    <Suspense
      fallback={
        <Skeleton
          className={cn("w-full rounded-radius-md", ACCOUNT_MODULE_FALLBACK_HEIGHT[product])}
          data-testid={`${product}-account-module-skeleton`}
        />
      }
    >
      {children}
    </Suspense>
  )
}
