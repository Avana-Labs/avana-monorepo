"use client"

import { fixedDigits } from "@/app/lib/format"
import { useEffect, useMemo, useState, useSyncExternalStore } from "react"
import { createPortal } from "react-dom"
import { useConvexAuth, useQuery } from "convex/react"
import { api } from "@/convex/_generated/api"
import { resolveSeriesChange, resolveSeriesTone } from "@/app/components/charts/chart-data"
import { formatChartValue } from "@/app/components/charts/format"
import { rememberAddressTotal } from "@/app/components/site-chrome/account-total-store"
import { publishAccountFigures } from "@/app/components/site-chrome/account-figures-store"
import { HotMarketTrend } from "@/app/components/hot-markets/hot-market-trend"
import type { ChartPoint } from "@/app/components/charts/types"
import { useAmountDisplayPreferences } from "@/app/components/display-preferences"
import type { AccountPanelSlot } from "@/app/components/site-chrome/account-panel-slots"
import { PositionHealthCard } from "@/app/components/position-health-card"
import { RecentActivity } from "@/app/dashboard/recent-activity"
import { useSessionActivityRows } from "@/app/lib/activity/use-session-activity-rows"
import { useOptionalAvanaSessions } from "@/app/lib/avana-session/avana-sessions-context"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"
import { FitFigure } from "@/app/lib/ui/fit-figure"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import { usePortfolioNetValue } from "@/app/portfolio-2/use-net-value"
import { usePortfolioBorrow } from "@/app/portfolio-2/use-portfolio-borrow"
import { lpPoolLabel } from "@/app/lib/lend-system/market-labels"
import { knownMarketHref } from "@/app/lib/market-address/book"
import { portfolioChartFeed } from "@/app/portfolio-2/chart/portfolio-feed"
import {
  seededSandboxHistory,
  snapshotHistory,
  type HistoryFigures,
  type SnapshotRow,
} from "@/app/portfolio-2/chart/portfolio-history"
import { SANDBOX_ANCHOR_KEY } from "@/app/portfolio-2/chart/use-portfolio-history"

/** The days of snapshots Portfolio's chart reads: the same read, so both share one subscription. */
const SNAPSHOT_DAYS = 730
const NO_LABEL = () => ""

export function portfolioDayChange(
  history: readonly ChartPoint[],
  today: number,
  nowMs: number,
): { text: string; tone: "positive" | "negative" } {
  const points = portfolioChartFeed({ history, today, valueFormat: "usd", nowMs }).rangeData["1D"]
  const { changeAbs, pct } = resolveSeriesChange(points)
  const abs = formatChartValue("usd", changeAbs)
  return { text: pct == null ? abs : `${abs} (${fixedDigits(Math.abs(pct), 2)}%)`, tone: resolveSeriesTone(points) }
}

export function portfolioDaySeries(history: readonly ChartPoint[], today: number, nowMs: number): number[] {
  return portfolioChartFeed({ history, today, valueFormat: "usd", nowMs }).rangeData["1D"].map((point) => point.value)
}

function sandboxAnchor(walletId: string): { at: number; figures: HistoryFigures } | null {
  try {
    const raw = window.sessionStorage.getItem(SANDBOX_ANCHOR_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { wallet?: unknown; at?: unknown; figures?: Partial<HistoryFigures> }
    const figures = parsed.figures
    if (parsed.wallet !== walletId || typeof parsed.at !== "number" || !figures) return null
    const { netValueUsd, suppliedUsd, borrowedUsd, lowestHealthFactor, pledgedUsd, stakedUsd } = figures
    if (
      ![netValueUsd, suppliedUsd, borrowedUsd].every((value) => typeof value === "number" && Number.isFinite(value))
    ) {
      return null
    }
    const kept = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0
    return {
      at: parsed.at,
      figures: {
        netValueUsd: netValueUsd ?? 0,
        suppliedUsd: suppliedUsd ?? 0,
        borrowedUsd: borrowedUsd ?? 0,
        lowestHealthFactor:
          typeof lowestHealthFactor === "number" && lowestHealthFactor > 0 ? lowestHealthFactor : null,
        ...(kept(pledgedUsd) ? { pledgedUsd } : {}),
        ...(kept(stakedUsd) ? { stakedUsd } : {}),
      },
    }
  } catch {
    return null
  }
}

function useSnapshotNetValues(wallet: string | null, nowMs: number): ChartPoint[] | null {
  if (!hasConvexClient) return wallet ? [] : null
  return useStoredNetValues(wallet, nowMs)
}

function useStoredNetValues(wallet: string | null, nowMs: number): ChartPoint[] | null {
  const { isAuthenticated } = useConvexAuth()
  const rows = useQuery(
    api.wallet.snapshots.list,
    wallet && isAuthenticated ? { wallet, days: SNAPSHOT_DAYS } : "skip",
  ) as SnapshotRow[] | undefined
  return useMemo(() => (rows ? snapshotHistory(rows, [], nowMs, NO_LABEL).netValue : null), [nowMs, rows])
}

function useNetValueHistory(walletId: string, sandbox: boolean, nowMs: number): ChartPoint[] | null {
  const chainWallet = !sandbox && /^0x[0-9a-fA-F]{40}$/.test(walletId) ? walletId.toLowerCase() : null
  const stored = useSnapshotNetValues(chainWallet, nowMs)
  const seeded = useMemo(() => {
    if (!sandbox) return null
    const anchor = sandboxAnchor(walletId)
    return anchor ? seededSandboxHistory(anchor, `${walletId}:portfolio`, NO_LABEL).netValue : null
  }, [sandbox, walletId])
  return sandbox ? seeded : stored
}

/** "$805,345.61" as its whole part and its cents (".61", or ",61" where the locale writes a decimal comma). */
export function splitCents(text: string): [string, string] {
  return /[.,]\d{2}$/.test(text) ? [text.slice(0, -3), text.slice(-3)] : [text, ""]
}

/** How long the total must hold still, once every input has arrived, before the panel shows it. */
export const BALANCE_SETTLE_MS = 500

export function useSettledValue(value: number, ready: boolean, settleMs = BALANCE_SETTLE_MS): boolean {
  const [settled, setSettled] = useState(false)
  useEffect(() => {
    if (!ready || settled) return
    const id = window.setTimeout(() => setSettled(true), settleMs)
    return () => window.clearTimeout(id)
  }, [ready, settled, settleMs, value])
  return settled
}

const lastSettledTotals = new Map<string, number>()
const totalListeners = new Set<() => void>()

const SETTLED_TOTALS_KEY = "avana.account-panel.settled-totals.v1"

function storedTotals(): Record<string, unknown> {
  try {
    return JSON.parse(window.localStorage.getItem(SETTLED_TOTALS_KEY) ?? "{}") as Record<string, unknown>
  } catch {
    return {}
  }
}

function rememberedTotal(walletId: string): number | undefined {
  const inMemory = lastSettledTotals.get(walletId)
  if (inMemory !== undefined) return inMemory
  const value = storedTotals()[walletId]
  return typeof value === "number" && Number.isFinite(value) ? value : undefined
}

function rememberTotal(walletId: string, value: number): void {
  if (lastSettledTotals.get(walletId) === value) return
  lastSettledTotals.set(walletId, value)
  try {
    window.localStorage.setItem(SETTLED_TOTALS_KEY, JSON.stringify({ ...storedTotals(), [walletId]: value }))
  } catch {
    // Storage full or blocked: the in-memory total still serves this page.
  }
  for (const listener of [...totalListeners]) listener()
}

function subscribeTotals(listener: () => void) {
  totalListeners.add(listener)
  return () => {
    totalListeners.delete(listener)
  }
}

const noTotal = () => undefined

function useRememberedTotal(walletId: string): number | undefined {
  return useSyncExternalStore(subscribeTotals, () => rememberedTotal(walletId), noTotal)
}

/** Tests only: forget every remembered total, as a fresh browser would. */
export function resetSettledTotalsForTests(): void {
  lastSettledTotals.clear()
}

function usePanelTotal(walletId: string, walletAddress?: string | null): number | undefined {
  const { netValueUsd, ready } = usePortfolioNetValue(walletId)
  const settled = useSettledValue(netValueUsd, ready)
  const remembered = useRememberedTotal(walletId)
  useEffect(() => {
    if (!settled) return
    rememberTotal(walletId, netValueUsd)
    rememberAddressTotal(walletAddress, netValueUsd)
  }, [settled, netValueUsd, walletAddress, walletId])
  return settled ? netValueUsd : remembered
}

/** Hands the header's notifications the Portfolio's net value and each borrow position's pair and health factor, so the bell never states other figures than the page. */
function AccountFiguresPublisher({ walletId, walletAddress }: { walletId: string; walletAddress?: string | null }) {
  const total = usePanelTotal(walletId, walletAddress)
  const { groups, loaded, session } = usePortfolioBorrow()
  const markets = session.state.markets
  const positions = useMemo(
    () =>
      loaded
        ? groups.flatMap((group) =>
            group.accounts.flatMap((block) => {
              const pool = block.supply?.pool ?? block.debts[0]?.pool
              const href = knownMarketHref("pool", block.accountId)
              if (!pool || !href) return []
              const name = markets[block.accountId]?.display?.name?.trim() || pool.name
              const healthFactor = block.borrowedUsd > 0 && Number.isFinite(block.healthFactor) ? block.healthFactor : null
              return [{ href, subject: lpPoolLabel({ name, venue: null }).pair, healthFactor }]
            }),
          )
        : undefined,
    [groups, loaded, markets],
  )
  useEffect(() => {
    if (!walletAddress) return
    publishAccountFigures({
      wallet: walletAddress,
      ...(total !== undefined ? { netValueUsd: total } : {}),
      ...(positions ? { positions } : {}),
    })
  }, [positions, total, walletAddress])
  useEffect(() => () => publishAccountFigures(null), [])
  return null
}

/** The panel's balance: the portfolio value at 22px in the app's normal figures, its cents muted, and its 24h change small under it. */
function AccountPanelValue({ walletId, walletAddress }: { walletId: string; walletAddress?: string | null }) {
  const { t } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const sandbox = useIsSandbox()
  const [nowMs] = useState(() => Date.now())
  const history = useNetValueHistory(walletId, sandbox, nowMs)
  const total = usePanelTotal(walletId, walletAddress)
  const change = useMemo(
    () => (history && total !== undefined ? portfolioDayChange(history, total, nowMs) : null),
    [history, nowMs, total],
  )
  const series = useMemo(
    () => (history && total !== undefined ? portfolioDaySeries(history, total, nowMs) : null),
    [history, nowMs, total],
  )
  if (total === undefined) {
    return (
      <div data-testid="account-panel-value" aria-busy="true">
        <div className="flex h-7 items-center" data-account-balance-placeholder="">
          <span className="h-6 w-40 animate-pulse rounded-radius-control bg-muted motion-reduce:animate-none" />
        </div>
        <div className="mt-0.5 flex h-4 items-center">
          <span className="h-3 w-28 animate-pulse rounded-radius-control bg-muted motion-reduce:animate-none" />
        </div>
      </div>
    )
  }
  const totalText = formatChartValue("usd", total)
  return (
    <div data-testid="account-panel-value" className="flex items-end justify-between gap-3">
      {/* No "Net value" label: the figure under the account speaks for itself; screen readers get it. */}
      <div className="min-w-0">
        <p
          className="mb-0 text-[22px] font-normal leading-7 tracking-[-0.01em] text-foreground"
          data-account-balance=""
          aria-label={showDollarAmounts ? `${t("Net value")}: ${totalText}` : t("Net value")}
        >
          {showDollarAmounts ? (
            <FitFigure
              value={totalText}
              render={(text) => {
                const [whole, cents] = splitCents(text)
                return (
                  <>
                    {whole}
                    <span className="text-muted-foreground">{cents}</span>
                  </>
                )
              }}
            />
          ) : (
            "••••••••"
          )}
        </p>
        {showDollarAmounts && change ? (
          <p className="mb-0 mt-0.5 flex items-center gap-1.5 text-[12px] leading-4">
            <span className={change.tone === "positive" ? "text-brand" : "text-rose-500"}>
              {change.tone === "positive" ? "▲" : "▼"} {change.text}
            </span>
            <span className="text-muted-foreground">{t("24h")}</span>
          </p>
        ) : null}
      </div>
      {/* The day's net value in small, as a Hot markets row draws its trend. */}
      {showDollarAmounts && series && change ? (
        <span className="mb-0.5 shrink-0" data-account-trend="">
          <HotMarketTrend series={series} up={change.tone === "positive"} width={96} height={36} />
        </span>
      ) : null}
    </div>
  )
}

function AccountPanelActivity() {
  const { walletId, rows } = useSessionActivityRows()
  return <RecentActivity rows={rows} walletId={walletId} maxRows={4} variant="panel" />
}

export function AccountPanelData({ slots }: { slots: readonly AccountPanelSlot[] }) {
  const sessions = useOptionalAvanaSessions()
  if (!sessions) return null
  return (
    <>
      {/* It also settles the panel's total before the panel opens. */}
      <AccountFiguresPublisher walletId={sessions.walletId} walletAddress={sessions.walletAddress} />
      {slots.map((slot) =>
        createPortal(
          slot.kind === "value" ? (
            <AccountPanelValue walletId={sessions.walletId} walletAddress={sessions.walletAddress} />
          ) : slot.kind === "health" ? (
            <PositionHealthCard />
          ) : (
            <AccountPanelActivity />
          ),
          slot.element,
          slot.id,
        ),
      )}
    </>
  )
}
