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
import { pledgeBorrowUsd } from "@/app/portfolio-2/unpledged-pools"
import type { WalletHolding } from "@/app/portfolio-2/use-depositable-tokens"
import { SANDBOX_SNAPSHOT_LIMITS, type SandboxSnapshot } from "@/convex/lib/askAI/sandboxSnapshot"
import { borrowSpokeName, formatBorrowPairLabel, marketBorrowApyFigures } from "@/app/lib/borrow-market-rows"
import { depositApyFigures } from "@/app/lib/lend-system/earn-apy"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { useWalletRewards } from "@/app/lib/rewards/use-wallet-rewards"
import { useRewardsWallet } from "@/app/lib/rewards/use-rewards-wallet"
import { entryOf } from "@/app/lib/sandbox-mode/umbrella-entry"
import { depositMarketId } from "@/app/portfolio-2/tabs/earn-tab"
import { useOptionalAvanaSessions as useOptionalSandboxSessions } from "@sandbox/app/lib/avana-session/avana-sessions-context"
import { weightedBorrowAprPct } from "@/app/portfolio-2/lp-account-model"
import { LOOP_SPOKES, loopBorrowRate, marketRowsForOlderBackend } from "./sandbox-market-rows"

/** An LP the wallet holds and has not pledged, with the most it could borrow at the app's safe maximum. */
export type WalletLpRow = { pair: string; venue: string; marketId: string; valueUsd: number; canBorrowUsd?: number }

/**
 * The wallet's unpledged LPs from the Borrow session, the read the Pledge card and the pickers use, largest first. What
 * each could borrow is the Portfolio's own figure (`pledgeBorrowUsd`): the lesser of Max LTV × value and the liquidation
 * value at a health factor of 1.10. Dividing the Max LTV by 1.10 read $7,216.53 beside the app's $7,938.19.
 */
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
        },
      ]
    })
    .sort((a, b) => b.valueUsd - a.valueUsd)
}

/** What the snapshot is built from: the Sandbox Portfolio's own figures and rows. */
export type SandboxSnapshotInput = {
  figures: PortfolioFigures
  walletUsd: number
  holdings: readonly WalletHolding[]
  /**
   * The Earn deposits; `baseApyPct` and `premiumApyPct` are the Portfolio's own figures for each (`depositApyFigures`):
   * the base APY and the green "+X%" on top, which add up to `apyPct`.
   */
  supplies: ReadonlyArray<{ symbol: string; balance: number; suppliedUsd: number; apyPct: number; baseApyPct?: number; premiumApyPct?: number }>
  groups: readonly BorrowSpokeGroup[]
  loops: ReadonlyArray<Pick<DashboardLoopRow, "position" | "market">>
  /** The wallet's unpledged LPs (walletLpRows); absent while they are still being read, so they are never sent as none. */
  walletLps?: readonly WalletLpRow[]
  /** What the tab is still reading ("loops", "wallet LPs"). */
  notReadYet?: readonly string[]
  /** The Portfolio's Activity rows (useSessionActivityRows), so Ask AI can read Sandbox Activity. */
  activity?: readonly PortfolioActivityRow[]
  /** The wallet's Umbrella stakes, with the reserve's APY, the cooldown's end and the claimable rewards when known. */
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
  /** Every Umbrella reserve as the Umbrella page lists it: its APY, cooldown and unstake window. */
  umbrellaReserves?: ReadonlyArray<{ symbol: string; apyPct?: number; cooldownDays?: number; unstakeWindowDays?: number }>
  /** The Rewards page's AVA points. */
  rewards?: { availablePoints: number; earnedPoints: number }
  /** The app's token prices for the tokens the snapshot names. */
  prices?: ReadonlyArray<{ symbol: string; priceUsd: number }>
  /** "wallet": a connected wallet's live positions on a chain (not simulated). Absent or "sandbox": the Sandbox tab's. */
  source?: "sandbox" | "wallet"
  /** The asker's time zone, so Activity times are given as their app shows them (never UTC). */
  timeZone?: string
  /** The markets, so each Borrow account says which tokens it lends (a Borrow card opens only where the token is lent). */
  borrowState?: Pick<BorrowSystemState, "markets" | "assets">
  now: number
}

/** The tokens an account's market lends ("USDC", "GHO"), or undefined when the market is not known here. */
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

/** The Spoke a loop borrows from: the Sandbox ledger's Loop Spoke, or on a chain its pool's own. */
function loopSpoke(market: DashboardLoopRow["market"], input: SandboxSnapshotInput): { spoke?: string } {
  const chainName = input.borrowState?.markets[market.poolSlug]?.spokeName
  const name = input.source === "wallet" ? chainName && borrowSpokeName(chainName) : market.category ? LOOP_SPOKES[market.category] : undefined
  return name ? { spoke: label(name) } : {}
}

/** A debt's borrow APY and green "+X%" from its APR and its market's premium, the Portfolio's `marketBorrowApyFigures`. */
function debtBorrowRate(aprPct: number, premiumBps: number | undefined): { borrowApyPct?: number; riskPremiumPct?: number } {
  if (finite(aprPct) == null) return {}
  const rate = marketBorrowApyFigures(aprPct, premiumBps)
  return optionalFigures({ borrowApyPct: rate.baseApyPct, riskPremiumPct: rate.premiumApyPct >= 0.005 ? rate.premiumApyPct : undefined })
}

/** The account's borrow APY and "+X%": its debts' weighted APR, split by its market's premium, as the Borrow tab does. */
function accountBorrowRate(block: BorrowSpokeGroup["accounts"][number], state: SandboxSnapshotInput["borrowState"]) {
  if (!(block.borrowedUsd > 0)) return {}
  const aprPct = weightedBorrowAprPct(block.debts.map((row) => ({ usd: row.borrowedUsd, aprPct: row.borrowApr })))
  return aprPct == null ? {} : debtBorrowRate(aprPct, state?.markets[block.accountId]?.listPremiumBps)
}

/**
 * The Sandbox positions Ask AI is sent with each question, since they exist only in this tab: the Portfolio hero's
 * figures, then its wallet, Earn, Borrow and Loop rows. Within the server's bounds (row counts, label length, finite
 * numbers), so a large Sandbox never fails a question.
 */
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
      ? { rewards: { availablePoints: input.rewards.availablePoints, earnedPoints: input.rewards.earnedPoints } }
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
          })),
          // Every LP's count and totals: the rows stop at the server's limit, a wallet can hold more (43, 22 Dec).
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
      // The Portfolio's base APY and green "+X%" (24 Dec QA: "List my Earn deposits" read GHO 5.05%, Portfolio 4.06% +0.99%).
      ...optionalFigures({ baseApyPct: row.baseApyPct, riskPremiumPct: row.premiumApyPct }),
    })),
    borrow: rows(
      input.groups.flatMap((group) =>
        group.accounts
          .filter((block) => block.collateralUsd > 0 || block.borrowedUsd > 0)
          .map((block) => ({
            venue: label(group.venue),
            // The account's market: what a Repay, Borrow or Remove card for this row is opened on.
            marketId: label(block.accountId),
            // The pair as Borrow and Portfolio write it: "weETH / WETH", never "weETH / ETH".
            pair: label(pairLabel(block.supply?.pool.name ?? block.debts[0]?.pool.name) ?? group.venue),
            collateralUsd: money(block.collateralUsd),
            debtUsd: money(block.borrowedUsd),
            availableUsd: money(block.availableUsd),
            ...(lentBy(input.borrowState, block.accountId) ? { lends: lentBy(input.borrowState, block.accountId) } : {}),
            healthFactor: finite(block.healthFactor),
            // The account's borrow APY and "+X%" as the Portfolio's Borrow tab shows them (one market, one premium).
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
      // A loop's debt is a loan: its rate as the Loop page shows it, and the Spoke it is borrowed from.
      ...(finite(market.debt.borrowApy) != null ? loopBorrowRate(market.debt) : {}),
      ...loopSpoke(market, input),
    })),
  }
}

/** The asker's own time zone ("America/New_York"), or none where the browser does not say. */
export function askerTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined
  } catch {
    return undefined
  }
}

/**
 * What a question carries while the Portfolio is still loading the positions: that they are loading, and no figure,
 * so Ask AI says "still loading" instead of answering from a part of them (23 Dec review: "$55,777.62 deposited" 4 s
 * after the page opened, while Portfolio read $301,234.00).
 */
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

/** Whether the snapshot only says the positions are still loading (positionsLoadingSnapshot): it holds no figure. */
export function positionsStillLoading(snapshot: SandboxSnapshot | null | undefined): boolean {
  return Boolean(snapshot?.notReadYet?.some((part) => part === "positions"))
}

/**
 * The snapshot for a backend from before the standing context (24 Dec): without each row's base APY and premium,
 * the Umbrella APYs and cooldowns, the Rewards points, the prices and the Earn market list its validator rejects, so it
 * still gets every position until it is deployed.
 */
export function snapshotBeforeStanding(snapshot: SandboxSnapshot): SandboxSnapshot {
  const { umbrellaReserves: _reserves, rewards: _rewards, prices: _prices, earnMarkets: _earnMarkets, ...older } = snapshot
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

/**
 * The snapshot for a backend from before 23 Dec: the Sandbox market rows in their first shape, without the Loop net
 * APY, leverage and borrow APY its validator rejects, so its market answers keep every row until it is deployed. The
 * time zone too, which it does not know.
 */
export function snapshotBeforeMarkets(snapshot: SandboxSnapshot): SandboxSnapshot {
  const { timeZone: _timeZone, checkins: _checkins, ...older } = snapshot
  return older.markets ? { ...older, markets: marketRowsForOlderBackend(older.markets) } : older
}

/** The snapshot with the fields a backend from before 21 Dec rejects left out (the markets and LP totals too). */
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

/**
 * The asker's positions for this question. Just after the page opens they are still being read: every question waits
 * until they are (in any language, worded any way: "Combien j'ai emprunté ?" is as much about the wallet as "my debt"),
 * so an answer never comes from a part of them. Still loading after the wait: the snapshot says so, never a part.
 */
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
    // A failed read is not a loading one: questions stop waiting for it.
    this.props.onFailed()
  }
  render() {
    return this.state.failed ? null : this.props.children
  }
}

const sandboxClient = (): ConvexReactClient => getSandboxConvexClient()
const noop = () => undefined

/** Hands up the Rewards page's AVA points for the wallet that page shows (the Sandbox wallet in Sandbox). */
function RewardsReader({ walletId, onRead }: { walletId: string | null | undefined; onRead: (rewards: SandboxSnapshotInput["rewards"]) => void }) {
  const pageWallet = useRewardsWallet()
  const rewards = useWalletRewards(walletId ?? pageWallet)
  const availablePoints = rewards?.availablePoints
  const earnedPoints = rewards?.earnedPoints
  useEffect(
    () => onRead(availablePoints === undefined || earnedPoints === undefined ? undefined : { availablePoints, earnedPoints }),
    [availablePoints, earnedPoints, onRead],
  )
  return null
}

/** The Sandbox's Umbrella session, as `SandboxUmbrellaProvider` reads it. */
type SandboxUmbrellaSession = Parameters<typeof entryOf>[0] & { markets?: Record<string, { symbol: string }>; positions?: Record<string, { pendingRewardsUsd?: number }> }

const SECONDS_PER_DAY = 86_400

/**
 * Each Sandbox Umbrella reserve as the Umbrella page shows it, through the page's own `entryOf`: its APY
 * (`market.rewardApr`, "6.61% APY"), its cooldown and unstake window in days, and each stake's claimable rewards.
 */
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

/**
 * The app's price of each token the snapshot names (a pair or a pool name is split into its tokens: "cbBTC / WETH",
 * "Uniswap v4 ETH/USDC 0.05%"), each once, ETH and BTC always: what liquidation math needs. A word with no price is
 * left out.
 */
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

/**
 * Keeps `snapshotRef` on the Portfolio's current figures (the Sandbox tab's, or a connected wallet's live read), so
 * the next question carries them. Holds null until the Portfolio has loaded, so a question never carries zeros that are not the user's.
 */
export function SandboxPortfolioSnapshotSource({
  snapshotRef,
  source = "sandbox",
}: {
  snapshotRef: MutableRefObject<SandboxSnapshot | null>
  /** "wallet" on a chain: the same live read the side panel and the Portfolio show. */
  source?: "sandbox" | "wallet"
}) {
  const { walletId } = useAvanaIdentity()
  // The hero's own figures, so Ask AI states the net value the Portfolio shows, to the cent (S7-124). While the hero
  // still shows its loading frame, the net value is named as not read yet.
  const { summary, lend, borrow, loops, wallet, umbrella, heroFigures: figures, figuresSettled } = usePortfolioFigures(walletId)
  // The wallet rows too: built before balances and prices load, the snapshot told Ask AI "0 GHO" beside 50,892 GHO
  // (14 Dec 2026). A funded wallet with no priced row yet is still loading.
  const walletReady = wallet.loaded && !(summary.walletBalanceUsd > 0 && wallet.holdings.length === 0)
  const ready = summary.ready && lend.loaded && borrow.loaded && walletReady && umbrella.loaded
  const lpsLoaded = borrow.session.lpBalancesLoaded !== false
  const borrowState = borrow.session.state
  const walletLps = useMemo(() => (lpsLoaded ? walletLpRows(borrowState, walletId) : undefined), [borrowState, lpsLoaded, walletId])
  const loopsLoading = loops.loading
  // Without Activity (its read failed), the snapshot still carries the positions; while it loads, it says so.
  const [activity, setActivity] = useState<ActivityRead>(ACTIVITY_LOADING)
  const activityFailed = useCallback(() => setActivity(ACTIVITY_FAILED), [])
  const timeZone = useMemo(() => askerTimeZone(), [])
  // Each deposit's base APY and green "+X%" as Portfolio's Earn tab shows them (`depositApyFigures` on its market).
  const lendMarkets = lend.lendSession?.state.markets
  const supplies = useMemo(
    () =>
      lend.data.investments.map((inv) => {
        const rate = depositApyFigures(lendMarkets?.[depositMarketId(inv, lendMarkets)], inv.apyPct)
        return { ...inv, baseApyPct: rate.baseApyPct, premiumApyPct: rate.premiumApyPct }
      }),
    [lend.data.investments, lendMarkets],
  )
  // The Umbrella page's figures: each reserve's APY, cooldown and unstake window, and each stake's claimable rewards.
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
  const priceFor = useCanonicalPriceFor()

  useEffect(() => {
    // Until the Portfolio has loaded, a question says the positions are loading, never a part of them. The figures are
    // the hero's only once they are settled: a stored copy, or prices from the server's seed, are not yet the user's.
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
  }, [activity, borrow.groups, figures, figuresSettled, supplies, loops.rows, loopsLoading, ready, snapshotRef, source, summary.walletBalanceUsd, timeZone, stakes, umbrellaFigures, rewards, priceFor, wallet.holdings, walletLps, borrowState])

  useEffect(() => () => void (snapshotRef.current = null), [snapshotRef])
  const reader = <ActivityRowsReader onRead={setActivity} />
  // The Rewards page's AVA points, read where that page reads them; a failed read leaves them out.
  const rewardsReader = (
    <ActivityBoundary onFailed={noop}>
      <RewardsReader walletId={walletId} onRead={setRewards} />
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
