// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
/**
 * The team's weekly report email (crons.ts, Mondays 08:00 UTC): new wallets, sign-ins, transactions, Ask AI use,
 * support requests, the most-used actions and markets and the busiest wallets, each against the week before.
 *
 * Built only from rows the app already stores; nothing extra is written for it. Each week is a bounded indexed range
 * read per table (`windowStats`), run twice (this week, last week) from one action, so the report costs two queries a
 * week. A source that reaches its row cap shows as "N+" rather than reading further.
 *
 * Not in the report, because the app records no visits: time on site, page views, clicks, and how long anyone stays.
 * The Sandbox runs in the visitor's tab, so its activity never reaches Convex either.
 */

import { v } from "convex/values"
import { internal } from "./_generated/api"
import { internalAction, internalQuery } from "./_generated/server"
import { emailSettings, sendTeamEmail } from "./lib/supportEmail"

const DAY_MS = 24 * 60 * 60 * 1000
export const WEEK_MS = 7 * DAY_MS
const TOP_N = 5

/** Most rows read per source and week; a capped source reports "N+". Exported for tests. */
export const ROW_CAPS = {
  activity: 2500,
  intents: 2000,
  sessions: 2000,
  memberships: 2000,
  askAI: 2000,
  support: 500,
  faucet: 1000,
} as const

type Source = keyof typeof ROW_CAPS
type Ranked = Array<{ key: string; count: number }>

export type WindowStats = {
  start: number
  end: number
  /** Sources that reached their row cap: their counts are lower bounds. */
  capped: string[]
  newWallets: number
  activeWallets: number
  signIns: number
  signInWallets: number
  onchainActions: number
  onchainTxs: number
  volumeUsd: number
  appTxs: number
  appTxsConfirmed: number
  appTxsFailed: number
  askAIAnswers: number
  askAIAskers: number
  supportRequests: number
  faucetClaims: number
  topActions: Ranked
  topMarkets: Ranked
  topWallets: Ranked
}

type CountKey = {
  [K in keyof WindowStats]: WindowStats[K] extends number ? K : never
}[keyof WindowStats]

function rank(counts: Map<string, number>, n = TOP_N): Ranked {
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, n)
    .map(([key, count]) => ({ key, count }))
}

function bump(counts: Map<string, number>, key: string) {
  counts.set(key, (counts.get(key) ?? 0) + 1)
}

/** One week's figures, from indexed range reads over [start, end). */
export const windowStats = internalQuery({
  args: { start: v.number(), end: v.number() },
  handler: async (ctx, { start, end }): Promise<WindowStats> => {
    const [activity, intents, sessions, memberships, telemetry, support, faucet] = await Promise.all([
      ctx.db
        .query("walletActivity")
        .withIndex("by_at", (q) => q.gte("at", start).lt("at", end))
        .take(ROW_CAPS.activity),
      ctx.db
        .query("intents")
        .withIndex("by_creation_time", (q) => q.gte("_creationTime", start).lt("_creationTime", end))
        .take(ROW_CAPS.intents),
      ctx.db
        .query("siweSessions")
        .withIndex("by_creation_time", (q) => q.gte("_creationTime", start).lt("_creationTime", end))
        .take(ROW_CAPS.sessions),
      ctx.db
        .query("memberships")
        .withIndex("by_creation_time", (q) => q.gte("_creationTime", start).lt("_creationTime", end))
        .take(ROW_CAPS.memberships),
      ctx.db
        .query("askAITelemetry")
        .withIndex("by_created", (q) => q.gte("createdAt", start).lt("createdAt", end))
        .take(ROW_CAPS.askAI),
      ctx.db
        .query("supportRequests")
        .withIndex("by_created_at", (q) => q.gte("createdAt", start).lt("createdAt", end))
        .take(ROW_CAPS.support),
      ctx.db
        .query("faucetGrants")
        .withIndex("by_creation_time", (q) => q.gte("_creationTime", start).lt("_creationTime", end))
        .take(ROW_CAPS.faucet),
    ])
    const sizes: Record<Source, number> = {
      activity: activity.length,
      intents: intents.length,
      sessions: sessions.length,
      memberships: memberships.length,
      askAI: telemetry.length,
      support: support.length,
      faucet: faucet.length,
    }
    const capped = (Object.keys(ROW_CAPS) as Source[]).filter((s) => sizes[s] >= ROW_CAPS[s])

    const active = new Set<string>()
    const actions = new Map<string, number>()
    const markets = new Map<string, number>()
    const perWallet = new Map<string, number>()
    const txs = new Set<string>()
    let volumeUsd = 0
    for (const row of activity) {
      active.add(row.wallet)
      txs.add(`${row.chainId}:${row.txHash.toLowerCase()}`)
      bump(actions, row.kind)
      bump(perWallet, row.wallet)
      if (row.page) bump(markets, row.page.slug)
      if (typeof row.amountUsd === "number" && Number.isFinite(row.amountUsd)) volumeUsd += Math.abs(row.amountUsd)
    }

    let appTxsConfirmed = 0
    let appTxsFailed = 0
    for (const row of intents) {
      active.add(row.wallet)
      if (row.status === "confirmed" || row.status === "indexed") appTxsConfirmed++
      if (row.status === "failed" || row.status === "dropped") appTxsFailed++
      // An app transaction not (yet) in the on-chain feed still counts once for its kind, market and wallet.
      if (!txs.has(`${row.chainId}:${row.txHash.toLowerCase()}`)) {
        bump(actions, row.kind)
        bump(perWallet, row.wallet)
        if (row.page) bump(markets, row.page.slug)
      }
    }

    const signInWallets = new Set(sessions.map((s) => s.wallet))
    for (const w of signInWallets) active.add(w)

    return {
      start,
      end,
      capped,
      // A wallet first seen this week; a membership created now for an older first sign (imported history) is not new.
      newWallets: memberships.filter((m) => m.firstSeenAt >= start).length,
      activeWallets: active.size,
      signIns: sessions.length,
      signInWallets: signInWallets.size,
      onchainActions: activity.length,
      onchainTxs: txs.size,
      volumeUsd,
      appTxs: intents.length,
      appTxsConfirmed,
      appTxsFailed,
      askAIAnswers: telemetry.length,
      askAIAskers: new Set(telemetry.map((r) => r.ownerSubject)).size,
      supportRequests: support.length,
      faucetClaims: faucet.length,
      topActions: rank(actions),
      topMarkets: rank(markets),
      topWallets: rank(perWallet),
    }
  },
})

/** The source whose row cap bounds each count. */
const SOURCE_OF: Partial<Record<CountKey, Source>> = {
  newWallets: "memberships",
  signIns: "sessions",
  signInWallets: "sessions",
  onchainActions: "activity",
  onchainTxs: "activity",
  volumeUsd: "activity",
  appTxs: "intents",
  askAIAnswers: "askAI",
  askAIAskers: "askAI",
  supportRequests: "support",
  faucetClaims: "faucet",
}

const count = (n: number) => n.toLocaleString("en-US")
const usd = (n: number) => `$${n.toLocaleString("en-US", { maximumFractionDigits: 0 })}`
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10)

/** "12 (+50% vs 8)", "3 (new; 0 last week)", "5 (same as last week)". */
export function versus(now: number, before: number, fmt: (n: number) => string = count) {
  if (before === 0) return now === 0 ? `${fmt(0)} (0 last week too)` : `${fmt(now)} (new; 0 last week)`
  if (now === before) return `${fmt(now)} (same as last week)`
  const pct = ((now - before) / before) * 100
  return `${fmt(now)} (${pct > 0 ? "+" : ""}${pct.toFixed(0)}% vs ${fmt(before)})`
}

/** The report's subject and plain text. */
export function formatWeeklyReport(cur: WindowStats, prev: WindowStats): { subject: string; text: string } {
  const plus = (key: CountKey) => {
    const source = SOURCE_OF[key]
    return source && cur.capped.includes(source) ? "+" : ""
  }
  const line = (label: string, key: CountKey, fmt: (n: number) => string = count) =>
    `${label}: ${versus(cur[key], prev[key], (n) => `${fmt(n)}${n === cur[key] ? plus(key) : ""}`)}`
  const list = (title: string, rows: Ranked) =>
    rows.length === 0 ? [`${title}: none`] : [`${title}:`, ...rows.map((r, i) => `  ${i + 1}. ${r.key} (${r.count})`)]

  const text = [
    `Avana weekly report, ${day(cur.start)} to ${day(cur.end)} (UTC)`,
    "",
    "Growth",
    line("New wallets", "newWallets"),
    line("Active wallets", "activeWallets"),
    line("Sign-ins", "signIns"),
    line("Wallets signed in", "signInWallets"),
    line("Starter-wallet claims", "faucetClaims"),
    "",
    "Activity",
    line("Transactions on chain", "onchainTxs"),
    line("Actions on chain", "onchainActions"),
    line("Volume on chain", "volumeUsd", usd),
    `${line("Transactions sent from the app", "appTxs")}; ${cur.appTxsConfirmed} confirmed, ${cur.appTxsFailed} failed or dropped`,
    line("Ask AI answers", "askAIAnswers"),
    line("Ask AI users", "askAIAskers"),
    line("Support requests", "supportRequests"),
    "",
    ...list("Most-used actions", cur.topActions),
    ...list("Most-used markets", cur.topMarkets),
    ...list("Busiest wallets (actions)", cur.topWallets),
    "",
    "Not tracked, so not in this report: time on site, page views, clicks, and how long visitors stay.",
    "Sandbox activity runs in the visitor's browser and is not counted.",
    ...(cur.capped.length ? [`Row cap reached, counts marked + are lower bounds: ${cur.capped.join(", ")}`] : []),
  ].join("\n")

  return {
    subject: `Avana weekly: ${cur.newWallets}${plus("newWallets")} new wallets, ${cur.onchainTxs}${plus("onchainTxs")} transactions`,
    text,
  }
}

/** The weekly cron: this week against the week before, one email. Skips (logged) when email is not set up. */
export const sendWeeklyReport = internalAction({
  args: {},
  handler: async (ctx): Promise<{ sent: boolean; reason?: string }> => {
    if (!emailSettings()) {
      console.warn("[weekly report] skipped: RESEND_API_KEY or SUPPORT_NOTIFY_EMAIL is not set")
      return { sent: false, reason: "not_configured" }
    }
    const end = Date.now()
    const start = end - WEEK_MS
    const cur: WindowStats = await ctx.runQuery(internal.weeklyReport.windowStats, { start, end })
    const prev: WindowStats = await ctx.runQuery(internal.weeklyReport.windowStats, { start: start - WEEK_MS, end: start })
    return await sendTeamEmail(formatWeeklyReport(cur, prev))
  },
})
