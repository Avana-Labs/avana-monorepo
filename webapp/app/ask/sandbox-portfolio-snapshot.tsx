"use client"

import { Component, useCallback, useEffect, useMemo, useState, type MutableRefObject, type ReactNode } from "react"
import type { DashboardLoopRow } from "@/app/dashboard/loop-collateral-table"
import { ConvexProvider, type ConvexReactClient } from "convex/react"
import { getSandboxConvexClient } from "@/app/lib/sandbox-mode/convex-client"
import { useAvanaIdentity } from "@/app/lib/avana-session/avana-sessions-provider"
import type { BorrowSpokeGroup } from "@/app/portfolio-2/borrow-groups"
import { loopKindLabel } from "@/app/portfolio-2/loop-groups"
import type { PortfolioFigures } from "@/app/portfolio-2/portfolio-hero"
import { usePortfolioFigures } from "@/app/portfolio-2/use-portfolio-figures"
import { useSessionActivityRows } from "@/app/lib/activity/use-session-activity-rows"
import type { PortfolioActivityRow } from "@/app/lib/data/providers/portfolio/types"
import type { BorrowSystemState } from "@/app/lib/borrow-system/model/types"
import { wadToPercent } from "@/app/lib/borrow-system/model/units"
import { pledgeBorrowUsd } from "@/app/portfolio-2/unpledged-pools"
import type { WalletHolding } from "@/app/portfolio-2/use-depositable-tokens"
import { SANDBOX_SNAPSHOT_LIMITS, type SandboxSnapshot } from "@/convex/lib/askAI/sandboxSnapshot"
import { formatBorrowPairLabel, marketBorrowApyFigures } from "@/app/lib/borrow-market-rows"
import { depositApyFigures } from "@/app/lib/lend-system/earn-apy"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { useWalletRewards } from "@/app/lib/rewards/use-wallet-rewards"
import { questsByTab } from "@/app/lib/data/rewards/quests"
import { useRewardsWallet } from "@/app/lib/rewards/use-rewards-wallet"
import { entryOf } from "@/app/lib/sandbox-mode/umbrella-entry"
import { depositMarketId } from "@/app/portfolio-2/tabs/earn-tab"
import { useOptionalAvanaSessions as useOptionalSandboxSessions } from "@sandbox/app/lib/avana-session/avana-sessions-context"
import { weightedBorrowAprPct } from "@/app/portfolio-2/lp-account-model"
import { useWalletHoldings } from "@/app/portfolio-2/tabs/use-wallet-holdings"
import { tokenPnl } from "@/app/dashboard/dashboard-wallet-tab"
import { buildLendBalanceMetrics } from "@/app/dashboard/dashboard-tab-metrics"
import { readablePoolName } from "@/app/lib/pool-names"
import { LOOP_SPOKES, loopBorrowRate, marketRowsForOlderBackend, pageMaxLtvPct } from "./sandbox-market-rows"

const optionalMaxLtv = (maxLtvPct: number | undefined) => (maxLtvPct !== undefined ? { maxLtvPct } : {})

/** An LP the wallet holds and has not pledged, with the most it could borrow at the app's safe maximum, and its market's Max LTV and risk premium. */
export type WalletLpRow = { pair: string; venue: string; marketId: string; valueUsd: number; canBorrowUsd?: number; maxLtvPct?: number; riskPremiumBps?: number }

/** What each could borrow is the Portfolio's own figure (`pledgeBorrowUsd`): the lesser of Max LTV × value and the liquidation value at a health factor of 1.10. */
export function walletLpRows(state: Pick<BorrowSystemState, "accounts" | "markets">, walletId: string | null | undefined): WalletLpRow[] {
  const balances = walletId ? state.accounts[walletId]?.walletLpBalancesUsd6 : undefined
  return Object.entries(balances ?? {})
    .flatMap(([marketId, usd6]): WalletLpRow[] => {
      const market = state.markets[marketId]
      const valueUsd = Number(usd6) / 1e6
      if (!market || !(valueUsd >= 0.01)) return []
      const canBorrowUsd = pledgeBorrowUsd(state as BorrowSystemState, walletId!, marketId, valueUsd)
      return [
        {
          pair: formatBorrowPairLabel({ name: market.display.name }),
          venue: market.spokeName ?? market.display.venue,
          marketId,
          valueUsd,
          ...(canBorrowUsd != null && canBorrowUsd > 0 ? { canBorrowUsd } : {}),
          // Max LTV as the Borrow page shows it, never the raw collateral factor.
          ...optionalMaxLtv(pageMaxLtvPct(wadToPercent(market.riskConfig.collateralFactorWad), wadToPercent(market.riskConfig.liquidationThresholdWad))),
          ...(Number.isFinite(market.listPremiumBps) ? { riskPremiumBps: market.listPremiumBps } : {}),
        },
      ]
    })
    .sort((a, b) => b.valueUsd - a.valueUsd)
}

export type SandboxSnapshotInput = {
  figures: PortfolioFigures
  walletUsd: number
  holdings: readonly WalletHolding[]
  supplies: ReadonlyArray<{ symbol: string; balance: number; suppliedUsd: number; apyPct: number; baseApyPct?: number; premiumApyPct?: number }>
  groups: readonly BorrowSpokeGroup[]
  loops: ReadonlyArray<Pick<DashboardLoopRow, "position" | "market">>
  /** The wallet's unpledged LPs (walletLpRows); absent while they are still being read, so they are never sent as none. */
  walletLps?: readonly WalletLpRow[]
  notReadYet?: readonly string[]
  activity?: readonly PortfolioActivityRow[]
  umbrella?: ReadonlyArray<{
    symbol: string
    amount: number
    valueUsd: number
    inCooldown: boolean
    apyPct?: number
    cooldownEndsAt?: number
    windowEndsAt?: number
    rewardsUsd?: number
  }>
  umbrellaReserves?: ReadonlyArray<{ symbol: string; apyPct?: number; cooldownDays?: number; unstakeWindowDays?: number }>
  rewards?: { availablePoints: number; earnedPoints: number; quests?: ReadonlyArray<{ title: string; reward: string; done: boolean }> }
  /** The Portfolio's Unrealized P/L, each unpledged LP's P/L and Total earnings, read as its Overview reads them. */
  pnl?: { unrealizedPnlUsd?: number; totalEarningsUsd?: number; lps?: ReadonlyArray<{ pair: string; pnlUsd: number }> }
  prices?: ReadonlyArray<{ symbol: string; priceUsd: number }>
  source?: "sandbox" | "wallet"
  /** The asker's time zone, so Activity times are given as their app shows them (never UTC). */
  timeZone?: string
  borrowState?: Pick<BorrowSystemState, "markets" | "assets">
  now: number
}

function lentBy(state: SandboxSnapshotInput["borrowState"], marketId: string): string[] | undefined {
  const market = state?.markets[marketId]
  if (!market) return undefined
  const symbols = market.relations.supportedBorrowAssetIds.map((id) => state?.assets[id]?.symbol).filter((symbol): symbol is string => Boolean(symbol))
  return [...new Set(symbols)].slice(0, SANDBOX_SNAPSHOT_LIMITS.rows).map(label)
}

const finite = (value: number | null | undefined) =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined
const money = (value: number) => finite(value) ?? 0
const label = (text: string) => text.slice(0, SANDBOX_SNAPSHOT_LIMITS.text)
const rows = <T,>(list: readonly T[]) => list.slice(0, SANDBOX_SNAPSHOT_LIMITS.rows)
/** Only the figures that are there: an absent or non-finite one is left out, never sent as zero. */
const optionalFigures = <T extends Record<string, number | undefined>>(fields: T): Partial<Record<keyof T, number>> =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => finite(value) != null)) as Partial<Record<keyof T, number>>

const pairLabel = (name: string | undefined) => (name?.includes("/") ? formatBorrowPairLabel({ name }) : name)

/**
 * A Sandbox loop's Spoke. A wallet's loop is named by its kind in its pair, as the Leverage tab names it ("Smart Leverage ·
 * GHO / USDC"), so its Spoke's chain name ("Uniswap v4 Loop Stable LPs", read "Uniswap v4 Dynamic Stable") is left out.
 */
function loopSpoke(market: DashboardLoopRow["market"], input: SandboxSnapshotInput): { spoke?: string } {
  const name = input.source === "wallet" ? undefined : market.category ? LOOP_SPOKES[market.category] : undefined
  return name ? { spoke: label(name) } : {}
}

function debtBorrowRate(aprPct: number, premiumBps: number | undefined): { borrowApyPct?: number; riskPremiumPct?: number } {
  if (finite(aprPct) == null) return {}
  const rate = marketBorrowApyFigures(aprPct, premiumBps)
  return optionalFigures({ borrowApyPct: rate.baseApyPct, riskPremiumPct: rate.premiumApyPct >= 0.005 ? rate.premiumApyPct : undefined })
}

function accountBorrowRate(block: BorrowSpokeGroup["accounts"][number], state: SandboxSnapshotInput["borrowState"]) {
  if (!(block.borrowedUsd > 0)) return {}
  const aprPct = weightedBorrowAprPct(block.debts.map((row) => ({ usd: row.borrowedUsd, aprPct: row.borrowApr })))
  return aprPct == null ? {} : debtBorrowRate(aprPct, state?.markets[block.accountId]?.listPremiumBps)
}

/** Within the server's bounds (row counts, label length, finite numbers), so a large Sandbox never fails a question. */
export function buildSandboxSnapshot(input: SandboxSnapshotInput): SandboxSnapshot {
  const { figures } = input
  return {
    asOf: input.now,
    ...(input.source === "wallet" ? { source: "wallet" as const } : {}),
    ...(input.timeZone ? { timeZone: label(input.timeZone) } : {}),
    ...(input.umbrella?.length
      ? {
          umbrella: rows(input.umbrella.filter((row) => row.amount > 0)).map((row) => ({
            symbol: label(row.symbol),
            amount: money(row.amount),
            valueUsd: money(row.valueUsd),
            ...(row.inCooldown ? { inCooldown: true } : {}),
            ...optionalFigures({
              apyPct: row.apyPct,
              cooldownEndsAt: row.inCooldown ? row.cooldownEndsAt : undefined,
              windowEndsAt: row.inCooldown ? row.windowEndsAt : undefined,
              rewardsUsd: row.rewardsUsd,
            }),
          })),
        }
      : {}),
    ...(input.umbrellaReserves?.length
      ? {
          umbrellaReserves: rows(input.umbrellaReserves).map((row) => ({
            symbol: label(row.symbol),
            ...optionalFigures({ apyPct: row.apyPct, cooldownDays: row.cooldownDays, unstakeWindowDays: row.unstakeWindowDays }),
          })),
        }
      : {}),
    ...(input.rewards && finite(input.rewards.availablePoints) != null && finite(input.rewards.earnedPoints) != null
      ? {
          rewards: {
            availablePoints: input.rewards.availablePoints,
            earnedPoints: input.rewards.earnedPoints,
            ...(input.rewards.quests?.length ? { quests: rows(input.rewards.quests).map((quest) => ({ title: label(quest.title), reward: label(quest.reward), done: quest.done })) } : {}),
          },
        }
      : {}),
    ...(input.pnl
      ? {
          pnl: {
            ...optionalFigures({ unrealizedPnlUsd: input.pnl.unrealizedPnlUsd, totalEarningsUsd: input.pnl.totalEarningsUsd }),
            ...(input.pnl.lps?.length
              ? { lps: rows(input.pnl.lps.filter((row) => finite(row.pnlUsd) != null)).map((row) => ({ pair: label(row.pair), pnlUsd: row.pnlUsd })) }
              : {}),
          },
        }
      : {}),
    ...(input.prices?.length
      ? {
          prices: rows(input.prices.filter((row) => finite(row.priceUsd) != null && row.priceUsd > 0)).map((row) => ({
            symbol: label(row.symbol),
            priceUsd: row.priceUsd,
          })),
        }
      : {}),
    ...(input.activity?.length ? { activity: rows([...input.activity].sort((a, b) => b.at.localeCompare(a.at))).map((row) => ({
      at: row.at,
      product: label(row.product),
      kind: label(row.kind),
      status: label(row.status),
      label: label(row.primaryLabel),
      detail: label(row.secondaryLabel),
      ...(finite(row.amountUsd) != null ? { amountUsd: finite(row.amountUsd) } : {}),
      ...(row.tokenAmountLabel ? { amount: label(row.tokenAmountLabel) } : {}),
    })) } : {}),
    ...(input.walletLps
      ? {
          walletLps: rows(input.walletLps).map((row) => ({
            pair: label(row.pair),
            venue: label(row.venue),
            marketId: label(row.marketId),
            // The cents the pages show: the server cuts the value to cents, and a raw one read a cent low in a reply.
            valueUsd: Math.round(money(row.valueUsd) * 100) / 100,
            ...(finite(row.canBorrowUsd) != null ? { canBorrowUsd: finite(row.canBorrowUsd) } : {}),
            ...(finite(row.maxLtvPct) != null ? { maxLtvPct: finite(row.maxLtvPct) } : {}),
            ...(finite(row.riskPremiumBps) != null ? { riskPremiumBps: finite(row.riskPremiumBps) } : {}),
          })),
          // Every LP's count and totals: the rows stop at the server's limit, a wallet can hold more.
          walletLpTotals: {
            count: input.walletLps.length,
            valueUsd: input.walletLps.reduce((total, row) => total + money(row.valueUsd), 0),
            canBorrowUsd: input.walletLps.reduce((total, row) => total + (finite(row.canBorrowUsd) ?? 0), 0),
          },
        }
      : {}),
    ...(input.notReadYet?.length ? { notReadYet: [...input.notReadYet] } : {}),
    netValueUsd: money(figures.netValueUsd),
    walletUsd: money(input.walletUsd),
    suppliedUsd: money(figures.suppliedUsd),
    borrowedUsd: money(figures.borrowedUsd),
    availableToBorrowUsd: money(figures.availableToBorrowUsd),
    netApyPct: finite(figures.netApyPct),
    lowestHealthFactor: finite(figures.lowestHealthFactor),
    lowestHealthWhere: figures.lowestHealthWhere ? label(figures.lowestHealthWhere) : undefined,
    wallet: rows(input.holdings.filter((row) => row.valueUsd > 0)).map((row) => ({
      symbol: label(row.symbol),
      amount: money(row.balance),
      valueUsd: money(row.valueUsd),
    })),
    lend: rows(input.supplies.filter((row) => row.suppliedUsd > 0)).map((row) => ({
      symbol: label(row.symbol),
      amount: money(row.balance),
      valueUsd: money(row.suppliedUsd),
      apyPct: finite(row.apyPct),
      ...optionalFigures({ baseApyPct: row.baseApyPct, riskPremiumPct: row.premiumApyPct }),
    })),
    borrow: rows(
      input.groups.flatMap((group) =>
        group.accounts
          .filter((block) => block.collateralUsd > 0 || block.borrowedUsd > 0)
          .map((block) => ({
            venue: label(group.venue),
            marketId: label(block.accountId),
            // The pair as Borrow and Portfolio write it: "weETH / WETH", never "weETH / ETH".
            pair: label(pairLabel(block.supply?.pool.name ?? block.debts[0]?.pool.name) ?? group.venue),
            collateralUsd: money(block.collateralUsd),
            debtUsd: money(block.borrowedUsd),
            availableUsd: money(block.availableUsd),
            ...(lentBy(input.borrowState, block.accountId) ? { lends: lentBy(input.borrowState, block.accountId) } : {}),
            healthFactor: finite(block.healthFactor),
            ...accountBorrowRate(block, input.borrowState),
            debts: block.debts
              .filter((debt) => debt.borrowedUsd > 0)
              .slice(0, SANDBOX_SNAPSHOT_LIMITS.debtsPerRow)
              .map((debt) => ({
                symbol: label(debt.debtAssetSymbol),
                ...(debt.debtAssetId ? { assetId: label(debt.debtAssetId) } : {}),
                usd: money(debt.borrowedUsd),
                aprPct: finite(debt.borrowApr),
                ...debtBorrowRate(debt.borrowApr, input.borrowState?.markets[block.accountId]?.listPremiumBps),
              })),
          })),
      ),
    ),
    loops: rows(input.loops).map(({ position, market }) => ({
      pair: label(`${loopKindLabel(market)} · ${market.pairLabel}`),
      collateralUsd: money(position.collateralValueUsd),
      debtUsd: money(position.debtValueUsd),
      debtSymbol: label(market.debt.symbol),
      leverage: finite(position.leverage),
      healthFactor: finite(position.healthFactor),
      ...(market.id ? { marketId: label(market.id) } : {}),
      ...(finite(market.debt.borrowApy) != null ? loopBorrowRate(market.debt) : {}),
      ...loopSpoke(market, input),
    })),
  }
}

export function askerTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined
  } catch {
    return undefined
  }
}

export function positionsLoadingSnapshot({ now, source, timeZone }: { now: number; source?: "sandbox" | "wallet"; timeZone?: string }): SandboxSnapshot {
  return {
    asOf: now,
    ...(source === "wallet" ? { source: "wallet" as const } : {}),
    ...(timeZone ? { timeZone: label(timeZone) } : {}),
    notReadYet: ["positions"],
    netValueUsd: 0,
    walletUsd: 0,
    suppliedUsd: 0,
    borrowedUsd: 0,
    availableToBorrowUsd: 0,
    wallet: [],
    lend: [],
    borrow: [],
    loops: [],
  }
}

export function positionsStillLoading(snapshot: SandboxSnapshot | null | undefined): boolean {
  return Boolean(snapshot?.notReadYet?.some((part) => part === "positions"))
}

export function snapshotBeforeStanding(snapshot: SandboxSnapshot): SandboxSnapshot {
  const { umbrellaReserves: _reserves, rewards: _rewards, prices: _prices, earnMarkets: _earnMarkets, pnl: _pnl, ...older } = snapshot
  return {
    ...older,
    loops: older.loops.map(({ borrowApyPct: _loopApy, riskPremiumPct: _loopPremium, spoke: _spoke, ...row }) => row),
    lend: older.lend.map(({ baseApyPct: _base, riskPremiumPct: _premium, ...row }) => row),
    borrow: older.borrow.map(({ borrowApyPct: _apy, riskPremiumPct: _premium, ...row }) => ({
      ...row,
      debts: row.debts.map(({ borrowApyPct: _debtApy, riskPremiumPct: _debtPremium, ...debt }) => debt),
    })),
    ...(older.umbrella
      ? {
          umbrella: older.umbrella.map(
            ({ apyPct: _apy, cooldownEndsAt: _ends, windowEndsAt: _window, rewardsUsd: _rewards, ...row }) => row,
          ),
        }
      : {}),
  }
}

export function snapshotBeforeMarkets(snapshot: SandboxSnapshot): SandboxSnapshot {
  const { timeZone: _timeZone, checkins: _checkins, ...older } = snapshot
  return older.markets ? { ...older, markets: marketRowsForOlderBackend(older.markets) } : older
}

export function snapshotForOlderBackend(snapshot: SandboxSnapshot): SandboxSnapshot {
  const { walletLps: _walletLps, notReadYet: _notReadYet, markets: _markets, walletLpTotals: _walletLpTotals, timeZone: _timeZone, checkins: _checkins, ...older } = snapshot
  return {
    ...older,
    loops: older.loops.map(({ marketId: _marketId, borrowApyPct: _loopApy, riskPremiumPct: _loopPremium, spoke: _spoke, ...row }) => row),
    borrow: older.borrow.map(({ lends: _lends, ...row }) => row),
  }
}

/** How long a question waits for positions that are still loading. */
const SNAPSHOT_WAIT_MS = 15_000

/** Just after the page opens they are still being read: every question waits until they are (in any language, worded any way: "Combien j'ai emprunté ?" is as much about the wallet as "my debt"), so an answer never comes from a part of them. */
export async function snapshotWhenRead(
  read: () => SandboxSnapshot | null,
  { expected, waitMs = SNAPSHOT_WAIT_MS, everyMs = 100 }: { expected: boolean; waitMs?: number; everyMs?: number },
): Promise<SandboxSnapshot | null> {
  const settled = () => {
    const snapshot = read()
    return Boolean(snapshot && !snapshot.notReadYet?.length)
  }
  if (expected) {
    const until = Date.now() + waitMs
    while (!settled() && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, everyMs))
  }
  return read()
}

type ActivityRead = { rows: readonly PortfolioActivityRow[]; loading: boolean }

/** Hands the Activity rows up, and whether they are still loading; mounted inside its own boundary, so a failed read never takes down Ask AI. */
function ActivityRowsReader({ onRead }: { onRead: (read: ActivityRead) => void }) {
  const { rows, loading } = useSessionActivityRows()
  useEffect(() => onRead({ rows, loading }), [loading, onRead, rows])
  return null
}

class ActivityBoundary extends Component<{ children: ReactNode; onFailed: () => void }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidCatch() {
    this.props.onFailed()
  }
  render() {
    return this.state.failed ? null : this.props.children
  }
}

const sandboxClient = (): ConvexReactClient => getSandboxConvexClient()
const noop = () => undefined

/** The quests the Rewards page credits as soon as it is open (rewards-page-client.tsx), with their points (Convex's CLIENT_QUEST_POINTS). */
export const QUESTS_CREDITED_ON_SIGHT = { "connect-wallet": 25, "share-referral-link": 15 } as const

/**
 * "Total earned" as the Rewards page shows it: the wallet's earned points, with the quests the page credits on sight (a
 * connected wallet, and the invite link once an invite counted) that the wallet has not been credited yet.
 */
export function rewardsPageEarned(rewards: { earnedPoints: number; completedQuests: ReadonlySet<string> }, hasWallet: boolean): number {
  const done = rewards.completedQuests
  const owed = !hasWallet
    ? []
    : [
        ...(!done.has("connect-wallet") ? (["connect-wallet"] as const) : []),
        ...(!done.has("share-referral-link") && (done.has("invite-first-wallet") || done.has("bring-3-active-users")) ? (["share-referral-link"] as const) : []),
      ]
  return owed.reduce((sum, quest) => sum + QUESTS_CREDITED_ON_SIGHT[quest], rewards.earnedPoints)
}

function RewardsReader({ walletId, onRead }: { walletId: string | null | undefined; onRead: (rewards: SandboxSnapshotInput["rewards"]) => void }) {
  const pageWallet = useRewardsWallet()
  const wallet = walletId ?? pageWallet
  const read = useWalletRewards(wallet)
  // Only the live figure: a copy this device kept from an earlier visit is older than the Rewards page's.
  const rewards = read?.kept ? undefined : read
  const earnedPoints = rewards ? rewardsPageEarned(rewards, Boolean(wallet)) : undefined
  // A quest credited on sight adds to the points that can be redeemed as well.
  const availablePoints = rewards && earnedPoints !== undefined ? rewards.availablePoints + earnedPoints - rewards.earnedPoints : undefined
  // Each quest as the Rewards page lists it, done or open (a connected wallet's first quest is done on sight), so quest progress is this wallet's own.
  const questsKey = rewards ? [...rewards.completedQuests, ...(wallet ? ["connect-wallet"] : [])].sort().join(",") : undefined
  useEffect(() => {
    if (availablePoints === undefined || earnedPoints === undefined) return onRead(undefined)
    const completed = new Set(questsKey ? questsKey.split(",") : [])
    const quests = Object.values(questsByTab({ earned: "" }, completed))
      .flat()
      .map((quest) => ({ title: quest.title, reward: quest.reward, done: quest.status === "claimed" }))
    onRead({ availablePoints, earnedPoints, quests })
  }, [availablePoints, earnedPoints, onRead, questsKey])
  return null
}

/** The wallet's P/L as the Portfolio's Overview and Wallet tab read it (useWalletHoldings): the total and each unpledged LP's line. */
function PnlReader({ walletId, onRead }: { walletId: string; onRead: (pnl: { unrealizedPnlUsd?: number; lps?: Array<{ pair: string; pnlUsd: number }> } | undefined) => void }) {
  const holdings = useWalletHoldings(walletId)
  const total = holdings.walletPnl?.pnlUsd
  const lps = holdings.poolEntries.flatMap((entry) => {
    const line = tokenPnl(entry.row, entry.unitBasis)
    return line ? [{ pair: entry.facts.marketName ?? readablePoolName(entry.row.name), pnlUsd: line.pnlUsd }] : []
  })
  const key = JSON.stringify([total, lps])
  useEffect(() => {
    const read = JSON.parse(key) as [number | undefined, Array<{ pair: string; pnlUsd: number }>]
    onRead(read[0] === undefined && !read[1].length ? undefined : { ...(read[0] !== undefined ? { unrealizedPnlUsd: read[0] } : {}), ...(read[1].length ? { lps: read[1] } : {}) })
  }, [key, onRead])
  return null
}

type SandboxUmbrellaSession = Parameters<typeof entryOf>[0] & { markets?: Record<string, { symbol: string }>; positions?: Record<string, { pendingRewardsUsd?: number }> }

const SECONDS_PER_DAY = 86_400

export function sandboxUmbrellaFigures(session: SandboxUmbrellaSession | null | undefined) {
  const reserves: Array<{ symbol: string; apyPct?: number; cooldownDays?: number; unstakeWindowDays?: number }> = []
  const byStakeId = new Map<string, { apyPct?: number; rewardsUsd?: number }>()
  if (!session?.markets) return { reserves, byStakeId }
  const now = BigInt(Math.floor(Date.now() / 1000))
  Object.keys(session.markets).forEach((marketId, index) => {
    const market = entryOf(session, marketId, index, now).market as unknown as { symbol: string; rewardApr: number | null; cooldown: bigint; window: bigint } | undefined
    if (!market) return
    const apyPct = market.rewardApr != null && Number.isFinite(market.rewardApr) ? Math.round(market.rewardApr * 100) / 100 : undefined
    reserves.push({ symbol: market.symbol, apyPct, cooldownDays: Number(market.cooldown) / SECONDS_PER_DAY, unstakeWindowDays: Number(market.window) / SECONDS_PER_DAY })
    const rewardsUsd = session.positions?.[marketId]?.pendingRewardsUsd
    byStakeId.set(`umbrella-stake:${marketId}`, { apyPct, ...(typeof rewardsUsd === "number" && Number.isFinite(rewardsUsd) ? { rewardsUsd } : {}) })
  })
  return { reserves, byStakeId }
}

/** The app's price of each token the snapshot names (a pair or a pool name is split into its tokens: "cbBTC / WETH", "Uniswap v4 ETH/USDC 0.05%"), each once, ETH and BTC always: what liquidation math needs. */
export function snapshotPrices(priceFor: (symbol: string) => number | undefined, names: readonly string[]) {
  const symbols = new Map<string, string>()
  for (const name of ["ETH", "BTC", ...names])
    for (const word of name.split(/[\s/·–-]+/))
      if (/^[A-Za-z][A-Za-z0-9.]{1,11}$/.test(word) && !symbols.has(word.toUpperCase())) symbols.set(word.toUpperCase(), word)
  return [...symbols.values()].flatMap((symbol) => {
    const priceUsd = priceFor(symbol)
    return typeof priceUsd === "number" && Number.isFinite(priceUsd) && priceUsd > 0 ? [{ symbol, priceUsd }] : []
  })
}

const ACTIVITY_LOADING: ActivityRead = { rows: [], loading: true }
const ACTIVITY_FAILED: ActivityRead = { rows: [], loading: false }

/** Holds null until the Portfolio has loaded, so a question never carries zeros that are not the user's. */
export function SandboxPortfolioSnapshotSource({
  snapshotRef,
  source = "sandbox",
}: {
  snapshotRef: MutableRefObject<SandboxSnapshot | null>
  source?: "sandbox" | "wallet"
}) {
  const { walletId } = useAvanaIdentity()
  // The hero's own figures, so Ask AI states the net value the Portfolio shows, to the cent (S7-124).
  const { summary, lend, borrow, loops, wallet, umbrella, heroFigures: figures, figuresSettled } = usePortfolioFigures(walletId)
  const walletReady = wallet.loaded && !(summary.walletBalanceUsd > 0 && wallet.holdings.length === 0)
  const ready = summary.ready && lend.loaded && borrow.loaded && walletReady && umbrella.loaded
  const lpsLoaded = borrow.session.lpBalancesLoaded !== false
  const borrowState = borrow.session.state
  const walletLps = useMemo(() => (lpsLoaded ? walletLpRows(borrowState, walletId) : undefined), [borrowState, lpsLoaded, walletId])
  const loopsLoading = loops.loading
  const [activity, setActivity] = useState<ActivityRead>(ACTIVITY_LOADING)
  const activityFailed = useCallback(() => setActivity(ACTIVITY_FAILED), [])
  const timeZone = useMemo(() => askerTimeZone(), [])
  const lendMarkets = lend.lendSession?.state.markets
  const supplies = useMemo(
    () =>
      lend.data.investments.map((inv) => {
        const rate = depositApyFigures(lendMarkets?.[depositMarketId(inv, lendMarkets)], inv.apyPct)
        return { ...inv, baseApyPct: rate.baseApyPct, premiumApyPct: rate.premiumApyPct }
      }),
    [lend.data.investments, lendMarkets],
  )
  const sandboxUmbrella = (useOptionalSandboxSessions() as { umbrella?: SandboxUmbrellaSession } | null | undefined)?.umbrella
  const umbrellaFigures = useMemo(() => (source === "sandbox" ? sandboxUmbrellaFigures(sandboxUmbrella) : null), [sandboxUmbrella, source])
  const stakes = useMemo(
    () =>
      umbrella.rows.map((row) => {
        const reserve = umbrellaFigures?.byStakeId.get(row.id)
        return reserve ? { ...row, apyPct: reserve.apyPct, rewardsUsd: reserve.rewardsUsd } : row
      }),
    [umbrella.rows, umbrellaFigures],
  )
  const [rewards, setRewards] = useState<SandboxSnapshotInput["rewards"]>()
  const [walletPnl, setWalletPnl] = useState<Omit<NonNullable<SandboxSnapshotInput["pnl"]>, "totalEarningsUsd">>()
  // Total earnings as the Overview reads it: what the Earn deposits have earned, when every deposit's interest is known
  // (none deposited and nothing earned is the Overview's dash, so no figure).
  const lendMetrics = buildLendBalanceMetrics(lend.tabData ?? lend.data)
  const nothingEarned = lendMetrics.totalSuppliedUsd <= 0 && !(lendMetrics.interestEarnedUsd > 0)
  const totalEarningsUsd = lendMetrics.interestKnown === false || nothingEarned ? undefined : lendMetrics.interestEarnedUsd
  const pnl = useMemo(() => (walletPnl || totalEarningsUsd !== undefined ? { ...walletPnl, ...(totalEarningsUsd !== undefined ? { totalEarningsUsd } : {}) } : undefined), [walletPnl, totalEarningsUsd])
  const priceFor = useCanonicalPriceFor()

  useEffect(() => {
    // Until the Portfolio has loaded, a question says the positions are loading, never a part of them.
    snapshotRef.current = ready
      ? buildSandboxSnapshot({
          figures,
          walletUsd: summary.walletBalanceUsd,
          holdings: wallet.holdings,
          supplies,
          groups: borrow.groups,
          loops: loops.rows,
          walletLps,
          borrowState,
          notReadYet: [
            ...(figuresSettled ? [] : ["net value"]),
            ...(loopsLoading ? ["loops"] : []),
            ...(walletLps ? [] : ["wallet LPs"]),
            ...(activity.loading ? ["activity"] : []),
          ],
          activity: activity.rows,
          umbrella: stakes,
          ...(umbrellaFigures?.reserves.length ? { umbrellaReserves: umbrellaFigures.reserves } : {}),
          ...(rewards ? { rewards } : {}),
          ...(pnl ? { pnl } : {}),
          prices: snapshotPrices(priceFor, [
            ...wallet.holdings.map((row) => row.symbol),
            ...supplies.map((row) => row.symbol),
            ...stakes.map((row) => row.symbol),
            ...borrow.groups.flatMap((group) => group.accounts.flatMap((block) => [block.supply?.pool.name ?? "", ...block.debts.map((debt) => debt.debtAssetSymbol)])),
            ...loops.rows.map(({ market }) => `${market.pairLabel}/${market.debt.symbol}`),
          ]),
          source,
          timeZone,
          now: Date.now(),
        })
      : positionsLoadingSnapshot({ now: Date.now(), source, timeZone })
  }, [activity, borrow.groups, figures, figuresSettled, supplies, loops.rows, loopsLoading, ready, snapshotRef, source, summary.walletBalanceUsd, timeZone, stakes, umbrellaFigures, rewards, pnl, priceFor, wallet.holdings, walletLps, borrowState])

  useEffect(() => () => void (snapshotRef.current = null), [snapshotRef])
  const reader = <ActivityRowsReader onRead={setActivity} />
  const rewardsReader = (
    <ActivityBoundary onFailed={noop}>
      <RewardsReader walletId={walletId} onRead={setRewards} />
      {walletId ? <PnlReader walletId={walletId} onRead={setWalletPnl} /> : null}
    </ActivityBoundary>
  )
  return (
    <>
      <ActivityBoundary onFailed={activityFailed}>
        {/* Ask AI's own backend connection wraps this page, so in Sandbox the Activity read is sent to the tab's
            engine explicitly; sent to the backend it failed with a Server Error and Ask AI never saw Activity. */}
        {source === "sandbox" ? <ConvexProvider client={sandboxClient()}>{reader}</ConvexProvider> : reader}
      </ActivityBoundary>
      {source === "sandbox" ? <ConvexProvider client={sandboxClient()}>{rewardsReader}</ConvexProvider> : rewardsReader}
    </>
  )
}
