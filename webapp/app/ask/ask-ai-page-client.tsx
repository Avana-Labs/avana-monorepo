"use client"

import { aprToApyPct } from "@/app/lib/rates/aave-reference"
import { stoppedAnswerIn, stoppedQuestionsIn, withoutRemovedQuestions } from "./ask-ai-stopped-turn"
import { planStepsFrom, toolStepsFromParts, withRunningPlan, withWebSearchStatus } from "./components/ask-ai-tool-activity"
import { setAskAIMentionSource, takeAskAIMentions } from "./components/ask-ai-mentions"
import { reasoningFromParts } from "./components/ask-ai-reasoning"
import { answerChartsFor, chartsBesideTables } from "./answer-charts"
import {
  AskAIProposalPanelCloseContext,
  AskAIProposalPanelContext,
  asProposal,
  askedHere,
  cardCannotRun,
  pendingCardOf,
  type AskAIProposal,
  type AskAIProposalOutcome,
} from "./components/ask-ai-action-proposal"
import { marketIcons } from "./components/ask-ai-card"
import { MARKDOWN_TABLE } from "./components/ask-ai-markdown-table"
import { withVenueFigures } from "./ask-ai-venue-figures"
import { AskAISidePanel } from "./components/ask-ai-side-panel"
import { chatContextUsage } from "./components/ask-ai-environment-store"
import { writeChatAddress } from "./chat-history"
import { safeInternalHref } from "@/app/lib/safe-links"
import { answerPendingProposal, proposalAnswerTaken, proposalAnswerWaits, runWhenShown, setKnownPendingCard } from "./components/ask-ai-voice"
import { AskAIKeepChatsCard } from "./components/ask-ai-keep-chats-card"
import { getAppSettings } from "@/app/lib/settings/app-settings"
import { trackEvent } from "@/app/lib/analytics/track-event"
import {
  AssistantRuntimeProvider,
  type AppendMessage,
  type ExternalThreadQueueAdapter,
  type ThreadAssistantMessagePart,
  type ThreadMessage,
  useExternalStoreRuntime,
} from "@assistant-ui/react"
import { useUIMessages } from "@convex-dev/agent/react"
import { useSearchParams } from "next/navigation"
import { useMutation, usePaginatedQuery, useQuery } from "convex/react"
import type { FunctionArgs } from "convex/server"
import type { Id } from "@/convex/_generated/dataModel"
import type { AskAISentImage } from "./components/ask-ai-attachments"
import { isPriceChartWidget } from "./components/ask-ai-price-chart-lazy"
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react"
import { AvanaIdentityContext } from "@/app/lib/avana-session/avana-sessions-context"
import type { AskAIUsage } from "@/convex/lib/askAI/chatProtocol"
import { api } from "@/convex/_generated/api"
import { useLiveSiweToken } from "@/app/lib/siwe/use-siwe-auth"
import { readPublicOnce } from "@/app/lib/convex/public-reads"
import { preloadAskAIAnswerParts } from "./components/ask-ai-lazy"
import { currentNetworkMode, useIsSandbox } from "@/app/lib/network-mode/client"
import { networkModeFor } from "@/app/lib/network-mode/modes"
import {
  askAISuggestionsFor,
  AskAIThread,
  type AskAIFileChip,
  type FriendlyAskAIError,
  isOverAskAILimit,
  toFriendlyAskAIError,
} from "./components/ask-ai-thread"
import { AskAIThreadList } from "./components/ask-ai-thread-list"
import { useAskAIProjects } from "./ask-ai-projects-data"
import { useAskAIChatOptions } from "./ask-ai-chat-options-data"
import type { AskAIChatActions, AskAIChatRef } from "./components/ask-ai-chat-menu"
import { AskAIChatDialogs, AskAIChatToast, askAIShareUrl, type AskAIChatDialog, type AskAIChatNotice } from "./components/ask-ai-chat-dialogs"
import { useKeptProfileName } from "@/app/lib/profile/kept-name"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { currentAskAIQuota } from "./components/ask-ai-quota-card"
import {
  ASK_AI_HAS_CHATS_KEY,
  ASK_AI_NETWORK_HAS_CHATS_KEYS,
  AskAILoadingBody,
  readAskAIReturning,
  resetAskAILoadingClock,
} from "./components/ask-ai-skeleton"
import { ASK_AI_MAIN_CLASS } from "./components/ask-ai-frame"
import { buildAaveCard } from "./components/ask-ai-aave-card"
import { formatActionUsd } from "@/app/lib/action-system/formatters"
import { fixedDigits, formatApy, formatMultiple, formatPercent, formatTokenAmount } from "@/app/lib/format"
import { ASK_AI_AMOUNT_MASK, ASK_AI_HOLDINGS_COLUMNS, type AskAIFinancialResult } from "./components/ask-ai-financial-result-card"
import { holdingAmount } from "@/app/portfolio-2/tabs/holdings-table"
import { formatTokenDisplaySymbol } from "@/app/lib/token-icons"
import {
  PORTFOLIO_WALLET_HREF,
  collateralLinks,
  debtLinks,
  earnLinks,
  loopLinks,
  umbrellaLinks,
  walletLinks,
  walletLpLinks,
  type AskAIHoldingLinks,
} from "./ask-ai-holding-links"
import { useOptionalDisplayPreferences } from "@/app/components/display-preferences"
import { askerFor, personalChanges, useSandboxProfileName, type Asker } from "./ask-ai-personal"
import {
  AskAIMessageImagesSubscriber,
  AskAIMessagePartsSubscriber,
  type AskAIMessageImagesRow,
  type AskAIMessagePartsRow,
} from "./message-parts-subscriber"
import { ASK_AI_CONFIG, askAiModeRunsEnabled } from "@/convex/lib/askAI/config"
import { shouldBuildModeRunForTurn, type AskAiRun } from "@/convex/lib/askAI/modeRun"
import { portfolioCardFor } from "@/convex/lib/askAI/cardPolicy"
import type { SandboxSnapshot } from "@/convex/lib/askAI/sandboxSnapshot"
import {
  SandboxPortfolioSnapshotSource,
  askerTimeZone,
  positionsStillLoading,
  snapshotBeforeMarkets,
  snapshotBeforeStanding,
  snapshotForOlderBackend,
  snapshotWhenRead,
} from "./sandbox-portfolio-snapshot"
import { chainMarketRows, sandboxEarnMarkets, sandboxMarketRows, withoutAssetBorrowed, withoutRowLinks, type SandboxMarketRow } from "./sandbox-market-rows"
import { applySandboxCheckinChanges, sandboxCheckinRows } from "./ask-ai-sandbox-checkins"
import { borrowApyPct, riskPremiumRangeLabel, shownMaxLtvPct } from "@/app/lib/borrow-market-rows"
import { marketHref as marketPageHref } from "@/app/lib/market-address/book"

type EnqueueTurnArgs = FunctionArgs<typeof api.askAI.enqueueTurn>

/** The chat list each wallet last read in this tab ("" for a guest). */
const keptThreadLists = new Map<string, unknown>()
const backendClient = async () => (await import("./ask-ai-convex-boundary")).askAIBackendClient()
const CHAIN_MARKET_READS = {
  list: async () => (await readPublicOnce("markets:listMarketSnapshots")) ?? (await (await backendClient())?.query(api.markets.listMarketSnapshots, {})) ?? [],
  loops: async () => (await readPublicOnce("loop:markets")) ?? (await (await backendClient())?.query(api.loop.markets, {})) ?? [],
  umbrella: async () => {
    const mode = currentNetworkMode()
    const chainId = mode ? networkModeFor(mode).chainId : null
    if (!chainId) return []
    return (await import("@/app/components/hot-markets/umbrella-chain-markets")).readUmbrellaChainMarkets(chainId)
  },
}

const OLDER_BACKEND = /sandboxSnapshot|activity|memory|source|umbrella|walletLps|walletLpTotals|markets|notReadYet|timeZone|mentions|asker|marketId|assetId|ArgumentValidationError|Server Error/

/** Whether a refused send is asked again with an older, plainer shape. */
export function retriesWithOlderShape(error: unknown, backend: "older" | "current" | "unknown" = "older"): boolean {
  const data = (error as { data?: unknown } | null | undefined)?.data
  if (data !== undefined && data !== null) {
    const message = typeof data === "object" ? (data as { message?: unknown }).message : data
    return typeof message === "string" && message.startsWith("Sandbox snapshot is invalid")
  }
  if (backend === "current") return false
  return OLDER_BACKEND.test(backend === "unknown" ? String(error).replace(/Server Error/g, "") : String(error))
}

/** How long the page waits for the chat list before it opens without it. */
export const ASK_AI_LIST_WAIT_MS = 3_000

/** The note a message over the server's limit gets instead of being sent. */
function tooLongMessage(): string {
  return `Messages can be up to ${ASK_AI_CONFIG.maxInputCharacters.toLocaleString("en-US")} characters. Shorten this one and send it again.`
}

type PendingTurn = {
  id: string
  clientRequestId: string
  promptMessageId?: string
  prompt: string
  startedAt: number
  error?: FriendlyAskAIError
  images?: string[]
  files?: AskAIFileChip[]
  /** What was attached, to send again if the message never reached the server. */
  sent?: readonly AskAISentImage[]
}

function isImageRow(image: Record<string, unknown>): boolean {
  return typeof image.contentType !== "string" || image.contentType.startsWith("image/")
}

export function messageImageUrls(rows: readonly unknown[]): Map<string, string[]> {
  const byMessage = new Map<string, string[]>()
  for (const row of rows) {
    const r = asObject(row)
    if (typeof r.promptMessageId !== "string" || !Array.isArray(r.images)) continue
    const urls = r.images.flatMap((image) => {
      const file = asObject(image)
      const url = file.url
      return isImageRow(file) && typeof url === "string" && /^https?:/.test(url) ? [url] : []
    })
    if (urls.length) byMessage.set(r.promptMessageId, urls)
  }
  return byMessage
}

export function messageFileChips(rows: readonly unknown[]): Map<string, AskAIFileChip[]> {
  const byMessage = new Map<string, AskAIFileChip[]>()
  for (const row of rows) {
    const r = asObject(row)
    if (typeof r.promptMessageId !== "string" || !Array.isArray(r.images)) continue
    const files = r.images.flatMap((image) => {
      const file = asObject(image)
      const { url, name } = file
      return !isImageRow(file) && typeof url === "string" && /^https?:/.test(url)
        ? [{ url, name: typeof name === "string" && name ? name : "File" }]
        : []
    })
    if (files.length) byMessage.set(r.promptMessageId, files)
  }
  return byMessage
}

export function userImageUrls(parts: unknown): string[] {
  if (!Array.isArray(parts)) return []
  return parts.flatMap((part) => {
    const p = asObject(part)
    const url = typeof p.url === "string" ? p.url : ""
    const type = typeof p.mediaType === "string" ? p.mediaType : ""
    return p.type === "file" && type.startsWith("image") && /^(https:|http:|blob:|data:image\/)/.test(url) ? [url] : []
  })
}

// Lane B persists these; Lane C only reads them and never fabricates fields that are absent.

type PersistedRichParts = {
  tool?: { name: string; query: string; request: string; result: string }
  retrievalChunks?: Array<{ title: string; locator: string; text: string; score?: number }>
  sources?: unknown[]
  visual?: { kind?: "aave_apy"; label: string; value: string; points: number[]; delta?: string }
  financialResults?: Array<{ kind?: string; dataProvenance?: string; payload: unknown }>
  modeRun?: AskAiRun
  widgets?: unknown[]
  usage?: AskAIUsage
  model?: string
  proposalOutcomes?: Record<string, AskAIProposalOutcome>
  thoughtMs?: number | null
  plan?: Array<{ tool: string; done?: boolean }>
}

type AskAIMetric = AskAIFinancialResult["metrics"][number]

const asObject = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" ? (value as Record<string, unknown>) : {}

const formatUsd = (value: unknown): string | null =>
  typeof value === "number" && Number.isFinite(value) ? formatActionUsd(value, { exact: true }) : null

/** Text that holds a money figure: a currency sign before or after the number. */
const CURRENCY_TEXT = /[$€£¥₹₩₽₺₦₱]|\b(USD|EUR|GBP|CHF|JPY)\b/

const maskAmount = (text: string | null, hidden: boolean): string | null =>
  text != null && hidden ? ASK_AI_AMOUNT_MASK : text

const pct = (ratio: unknown): string | null =>
  typeof ratio === "number" && Number.isFinite(ratio)
    ? formatPercent(ratio * 100)
    : null

// Health factor: null means no debt (effectively infinite); undefined/NaN → omit the metric.
const healthFactor = (value: unknown): string | null =>
  value === null
    ? "∞"
    : typeof value === "number" && Number.isFinite(value)
      ? // Two decimals in the viewer's digits, as the Portfolio and the panel beside it write a health factor ("1.80").
        fixedDigits(value, 2)
      : null


const NO_MESSAGES: never[] = []

let askOpenedSinceLoad = false

const ACTIVE_THREAD_STORAGE_KEY = "avana.ask-ai.active-thread"
/** Where pages built before the one chat list kept each network's open chat: read once, then cleared. */
const NETWORK_ACTIVE_THREAD_KEYS = [`${ACTIVE_THREAD_STORAGE_KEY}.sandbox`, `${ACTIVE_THREAD_STORAGE_KEY}.sepolia`]

/** The chat this tab had open: one chat list on every network, so a switch between Sandbox and Sepolia keeps it open. */
export function storedActiveThread(): string | null {
  try {
    if (!askOpenedSinceLoad) {
      askOpenedSinceLoad = true
      if (landedOnAsk()) for (const key of [ACTIVE_THREAD_STORAGE_KEY, ...NETWORK_ACTIVE_THREAD_KEYS]) window.sessionStorage.removeItem(key)
    }
    const stored = window.sessionStorage.getItem(ACTIVE_THREAD_STORAGE_KEY)
    if (stored) return stored
    return NETWORK_ACTIVE_THREAD_KEYS.map((key) => window.sessionStorage.getItem(key)).find(Boolean) ?? null
  } catch {
    return null
  }
}

export const ASK_AI_CHAT_PARAM = "chat"

export function chatFromUrl(search: string): string | null {
  const id = new URLSearchParams(search).get(ASK_AI_CHAT_PARAM)?.trim()
  return id && id.length <= 64 && /^[\w-]+$/.test(id) ? id : null
}

export function withChatInUrl(href: string, threadId: string | null): string {
  const url = new URL(href)
  if (threadId) url.searchParams.set(ASK_AI_CHAT_PARAM, threadId)
  else url.searchParams.delete(ASK_AI_CHAT_PARAM)
  // Written to the address bar: a path the parser turns into "//host" (from "/.//host") stays on this page's own.
  return safeInternalHref(`${url.pathname}${url.search}${url.hash}`) ?? `/ask${url.search}${url.hash}`
}

export function resetAskLandingForTests(): void {
  askOpenedSinceLoad = false
}

function landedOnAsk(): boolean {
  const entry = window.performance?.getEntriesByType?.("navigation")?.[0] as PerformanceNavigationTiming | undefined
  if (!entry || entry.type === "back_forward") return false
  try {
    return new URL(entry.name).pathname.startsWith("/ask")
  } catch {
    return false
  }
}

const TOKEN_FAMILIES = [
  ["eth", "weth", "steth", "wsteth", "reth", "weeth", "cbeth"],
  ["btc", "wbtc", "cbbtc", "tbtc", "lbtc"],
]
const tokenWords = (text: string) => text.toLowerCase().split(/[^a-z0-9]+/).filter((word) => /[a-z]/.test(word))

/** Whether every market the reply's tables name is one of the card's rows, with no more columns than the card has. */
export function coversTables(text: string, rows: ReadonlyArray<{ cells: string[] }>, columns: number): boolean {
  const key = (value: string) => value.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").split("·")[0]!.replace(/[*`\s]/g, "").toLowerCase()
  const have = new Set(rows.map((row) => key(row.cells[0] ?? "")))
  const tables = text.match(MARKDOWN_TABLE) ?? []
  if (tables.some((block) => block.split("\n")[0]!.split("|").length - 2 > columns)) return false
  const named = tables.flatMap((block) =>
    block
      .trim()
      .split("\n")
      .slice(2)
      .map((line) => key(line.split("|")[1] ?? "")),
  )
  return named.length > 0 && named.every((name) => have.has(name))
}

/** Whether every row of the reply's tables names one of the governance card's proposals ("#565", "565"), with no more columns than the card has. */
export function coversProposals(text: string, rows: ReadonlyArray<{ id: string }>, columns: number): boolean {
  const have = new Set(rows.map((row) => row.id))
  const tables = text.match(MARKDOWN_TABLE) ?? []
  if (tables.some((block) => block.split("\n")[0]!.split("|").length - 2 > columns)) return false
  const lines = tables.flatMap((block) => block.trim().split("\n").slice(2))
  return lines.length > 0 && lines.every((line) => (line.match(/\d+/g) ?? []).some((id) => have.has(id)))
}

export function rowsTheQuestionNeeds<R extends { cells: string[] }>(columns: readonly string[], rows: R[], question?: string, answer?: string): R[] {
  if (rows.length < 2) return rows
  const venue = columns.findIndex((column) => /^venue$/i.test(column))
  const named = (text: string | undefined) => {
    if (!text) return []
    const words = new Set(tokenWords(text))
    const said = (token: string) => words.has(token) || TOKEN_FAMILIES.some((family) => family.includes(token) && family.some((member) => words.has(member)))
    return rows.filter((row) => [row.cells[0], venue > 0 ? row.cells[venue] : undefined].some((cell) => cell && tokenWords(cell).some(said)))
  }
  const asked = named(question)
  const answered = named(answer)
  const about = asked.length ? asked : answered.length ? answered : rows
  if (!answer || /\b(all|every|each|list|compare|tous|toutes|todos|todas|alle)\b/i.test(question ?? "")) return about
  const quoted = about.filter((row) => quotesRow(answer, row))
  return quoted.length ? quoted : about
}

/** The rates a text states to a decimal ("4.21%", "4,21 %"), as written: value and decimals. */
const ratesIn = (text: string) =>
  Array.from(text.matchAll(/(\d+)[.,](\d+)\s?%/g), ([, whole, part]) => ({ value: Number(`${whole}.${part}`), decimals: part!.length }))

/** Whether an answer states one of a row's rates, at the answer's own precision. */
function quotesRow(answer: string, row: { cells: string[] }): boolean {
  const own = ratesIn(row.cells.join(" "))
  return ratesIn(answer).some(({ value, decimals }) => own.some((rate) => rate.value.toFixed(decimals) === value.toFixed(decimals)))
}

/** Asked for a market's link, the link is the answer: no table of other markets under it. */
export const answersWithLink = (question: string | undefined, answer: string): boolean =>
  /\b(?:link|url|address)\b|^\s*(?:please\s+)?open\b/i.test(question ?? "") && /\]\([^)]*\/(?:earn|borrow|leverage|loop)\/[^)]*\)/.test(answer)

export function isUnrelatedLoopCard(card: { title: string; rows?: Array<{ cells: string[] }> }, answer: string): boolean {
  return card.title === "Leverage rates" && ratesIn(answer).length > 0 && !(card.rows ?? []).some((row) => quotesRow(answer, row))
}

function withoutEmptyColumns<R extends { cells: string[] }>(columns: string[], rows: R[]): [string[], R[]] {
  const kept = columns.map((_, index) => index < 2 || rows.some((row) => row.cells[index] !== "—" && row.cells[index] !== "No data"))
  return [columns.filter((_, index) => kept[index]), rows.map((row) => ({ ...row, cells: row.cells.filter((_, index) => kept[index]) }))]
}

/** Two decimals in the viewer's digits and currency, as the market lists: to the cent under $10,000, compact from there. */
const formatCompactUsd = (value: unknown, _oneDecimal = false): string | null => {
  if (typeof value !== "number" || !Number.isFinite(value)) return null
  if (Math.abs(value) < 10_000) return formatActionUsd(value, { exact: true })
  return formatActionUsd(value, { compact: true })
}

function stressPairOf(where: string): string {
  const parts = where.split("·")
  return parts.find((part) => part.includes("/")) ?? parts[0] ?? ""
}

type RiskRow = { product: "borrow" | "loop"; pair: string; venue?: string; collateralUsd: unknown; debtUsd: unknown; availableUsd?: unknown; healthFactor: number | null }

/** The one position with debt a risk answer is about: the one the question names, else the closest to liquidation. */
function riskFocusOf(payload: Record<string, unknown>, question?: string) {
  const list = (key: string) => (Array.isArray(payload[key]) ? payload[key].map(asObject) : [])
  const finite = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null)
  const rows: RiskRow[] = [
    ...list("borrowPositions").map((row) => ({ product: "borrow" as const, pair: String(row.pair ?? ""), venue: typeof row.venue === "string" ? row.venue : undefined, collateralUsd: row.collateralUsd, debtUsd: row.debtUsd, availableUsd: row.availableUsd, healthFactor: finite(row.healthFactor) })),
    ...list("loops").map((row) => ({ product: "loop" as const, pair: String(row.pair ?? ""), collateralUsd: row.collateralUsd, debtUsd: row.debtUsd, healthFactor: finite(row.healthFactor) })),
  ].filter((row) => row.pair && (finite(row.debtUsd) ?? 0) > 0)
  const words = new Set(tokenWords(question ?? ""))
  const said = (token: string) => words.has(token) || TOKEN_FAMILIES.some((family) => family.includes(token) && family.some((member) => words.has(member)))
  const named = rows.filter((row) => {
    const symbols = tokenWords(stressPairOf(row.pair))
    return symbols.length > 0 && symbols.every(said)
  })
  const loopAsked = /\bloops?\b/i.test(question ?? "")
  const namedKind = named.filter((row) => (row.product === "loop") === loopAsked)
  const closest = asObject(payload.closestToLiquidation)
  const nearest = rows.filter((row) => row.product === closest.product && row.pair === closest.pair)
  const row = namedKind.length === 1 ? namedKind[0] : named.length === 1 ? named[0] : nearest.length === 1 ? nearest[0] : rows.length === 1 ? rows[0] : undefined
  if (!row) return null
  const title = stressPairOf(row.pair).trim()
  const rest = row.pair.split("·").map((part) => part.trim()).filter((part) => part && part !== title)
  const version = /\bv\d+\b/i.exec(row.venue ?? "")?.[0]
  const venueName = row.venue?.replace(/\s*\bv\d+\b/i, "").trim()
  return {
    collateralUsd: row.collateralUsd,
    debtUsd: row.debtUsd,
    availableUsd: row.product === "borrow" ? row.availableUsd : undefined,
    position: {
      icons: marketIcons(title),
      title,
      ...(version ? { tag: version.toLowerCase() } : {}),
      ...(row.product === "borrow" ? (venueName ? { subtitle: venueName } : {}) : rest.length ? { subtitle: rest.join(" · ") } : {}),
      healthFactor: row.healthFactor,
    },
  }
}

function marketHref(market: Record<string, unknown>): string | undefined {
  const slug = typeof market.slug === "string" && /^[a-z0-9:_-]+$/i.test(market.slug) ? market.slug : null
  if (!slug) return undefined
  if (market.scope === "lend") return marketPageHref("earn", slug)
  if (market.scope === "pool") return marketPageHref("pool", slug)
  if (market.scope === "asset") return marketPageHref("asset", slug)
  if (market.scope === "multiply" || market.kind === "loop") return marketPageHref("loop", slug)
  return undefined
}

/** The unpledged LPs the read counts beyond the rows it lists (it lists 20 of 35): one line, so the table still adds up. */
function unlistedLps(payload: Record<string, unknown>): Array<{ label: string; type: string; value: number; rate: null; premium: undefined; balance: null; links: AskAIHoldingLinks }> {
  const totals = asObject(payload.unpledgedLpTotals)
  const listed = Array.isArray(payload.unpledgedLps) ? payload.unpledgedLps.map(asObject) : []
  const count = typeof totals.count === "number" ? totals.count : 0
  const valueUsd = typeof totals.valueUsd === "number" ? totals.valueUsd : 0
  const listedUsd = listed.reduce((sum, row) => sum + (typeof row.valueUsd === "number" ? row.valueUsd : 0), 0)
  const more = count - listed.length
  const rest = Math.round((valueUsd - listedUsd) * 100) / 100
  // The Portfolio's Wallet tab lists every one of them.
  return more > 0 && rest > 0
    ? [{ label: `${more} more ${more === 1 ? "LP" : "LPs"}`, type: "Wallet LP", value: rest, rate: null, premium: undefined, balance: null, links: { href: PORTFOLIO_WALLET_HREF } }]
    : []
}

const metricOf = (label: string, value: string | null, after?: string | null): AskAIMetric | null =>
  value == null ? null : after != null ? { label, value, after } : { label, value }

// A financial tool result renders only when its verbatim payload already matches the card's display shape. Anything else is skipped — never fabricated.
function toFinancialResultCard(payload: unknown): AskAIFinancialResult | null {
  if (!payload || typeof payload !== "object") return null
  const record = payload as { kind?: unknown; title?: unknown; freshness?: unknown; asOf?: unknown; metrics?: unknown }
  if (typeof record.title !== "string" || !Array.isArray(record.metrics)) return null
  const metrics = record.metrics.filter(
    (metric): metric is AskAIMetric =>
      Boolean(metric) &&
      typeof metric === "object" &&
      typeof (metric as { label?: unknown }).label === "string" &&
      typeof (metric as { value?: unknown }).value === "string",
  )
  if (metrics.length === 0) return null
  const freshness =
    record.freshness === "fresh" || record.freshness === "stale" || record.freshness === "unavailable"
      ? record.freshness
      : undefined
  return {
    kind: (record.kind as AskAIFinancialResult["kind"]) ?? "portfolio",
    title: record.title,
    asOf: typeof record.asOf === "number" ? record.asOf : undefined,
    freshness,
    metrics,
  }
}

// Reshape a verbatim financial tool result into the display card, per tool kind. Returns null (card hidden) when the figures are absent — never invents them.
const capitalized = (word: string) => word.charAt(0).toUpperCase() + word.slice(1)

export function buildFinancialCard(
  kind: string | undefined,
  payload: unknown,
  question?: string,
  options: { hideAmounts?: boolean } = {},
): AskAIFinancialResult | null {
  const hideAmounts = options.hideAmounts === true
  if (kind?.startsWith("aave_")) return buildAaveCard(kind, payload, { hideAmounts })
  const shaped = toFinancialResultCard(payload)
  // A card that arrives already shaped carries its figures as text: its money (a currency sign) is masked there.
  if (shaped)
    return hideAmounts && shaped.kind !== "market" && shaped.kind !== "pool"
      ? {
          ...shaped,
          metrics: shaped.metrics.map((metric) => ({
            ...metric,
            value: CURRENCY_TEXT.test(metric.value) ? ASK_AI_AMOUNT_MASK : metric.value,
            ...(metric.after != null ? { after: CURRENCY_TEXT.test(metric.after) ? ASK_AI_AMOUNT_MASK : metric.after } : {}),
          })),
        }
      : shaped
  // Settings → Hide balances: the wallet's own amounts read as dots, as on Portfolio. Market figures (TVL, prices), health factors and rates stay.
  const usd = (value: unknown) => maskAmount(formatUsd(value), hideAmounts)
  const p = asObject(payload)
  if (p.walletRequired === true) return null
  const asOf = typeof p.asOf === "number" && p.asOf > 0 ? p.asOf : undefined
  const compact = (
    cardKind: AskAIFinancialResult["kind"],
    title: string,
    metrics: Array<AskAIMetric | null>,
  ): AskAIFinancialResult | null => {
    const clean = metrics.filter((metric): metric is AskAIMetric => metric !== null)
    return clean.length ? { kind: cardKind, title, asOf, metrics: clean } : null
  }
  const table = (
    cardKind: AskAIFinancialResult["kind"],
    title: string,
    columns: string[],
    rows: NonNullable<AskAIFinancialResult["rows"]>,
    metrics: AskAIMetric[] = [],
  ): AskAIFinancialResult | null => (rows.length ? { kind: cardKind, title, asOf, metrics, columns, rows } : null)
  switch (kind) {
    case "portfolio": {
      const t = asObject(p.totals)
      const rowsFor = (key: string) => (Array.isArray(p[key]) ? p[key].map(asObject) : null)
      const amountOf = (row: Record<string, unknown>) => {
        if (typeof row.valueUsd === "number" && Number.isFinite(row.valueUsd)) return row.valueUsd
        if (typeof row.valueUsd6 === "string" && Number.isFinite(Number(row.valueUsd6)))
          return Number(row.valueUsd6) / 1_000_000
        return 0
      }
      const signedSum = (rows: Record<string, unknown>[]) =>
        rows.reduce((sum, row) => sum + (row.state === "debt" ? -amountOf(row) : amountOf(row)), 0)
      const rawLend = rowsFor("lend")
      const rawBorrow = rowsFor("borrow")
      const rawLiquid = rowsFor("liquid")
      const liquidAssetIds = new Set((rawLiquid ?? []).map((row) => String(row.assetId ?? "")))
      const canonicalFromRows = {
        lend:
          rawLend == null
            ? undefined
            : signedSum(
                rawLend.filter((row) => !(row.state === "available" && liquidAssetIds.has(String(row.assetId ?? "")))),
              ),
        borrow:
          rawBorrow == null
            ? undefined
            : signedSum(
                rawBorrow.filter(
                  (row) =>
                    !(
                      row.state === "poolAvailable" &&
                      liquidAssetIds.has(String(row.poolId ?? row.assetId ?? row.marketId ?? ""))
                    ),
                ),
              ),
        liquid: rawLiquid == null ? undefined : signedSum(rawLiquid),
      }
      const productRows = [
        ["Earn", usd(t.lendNetValueUsd ?? canonicalFromRows.lend ?? t.lendNetUsd ?? t.lendUsd)],
        ["Borrow", usd(t.borrowNetValueUsd ?? canonicalFromRows.borrow ?? t.borrowNetUsd ?? t.borrowUsd)],
        // A loop's equity is its own row, as on the Portfolio: never inside Borrow.
        ["Leverage", usd(t.loopNetValueUsd)],
        ["Umbrella", usd(t.umbrellaNetValueUsd)],
        ["Liquid", usd(t.liquidNetValueUsd ?? canonicalFromRows.liquid ?? t.liquidNetUsd ?? t.liquidUsd)],
      ].flatMap(([product, value], index) => (value ? [{ id: `product-${index}`, cells: [product ?? "", value] }] : []))
      const ratePct = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? formatApy(value) : null)
      // A debt's own borrow APY too: the Debt rows read "—" beside a rate the read holds.
      const rateOf = (row: Record<string, unknown>) =>
        ratePct(row.netApyPct ?? row.apyPct ?? row.borrowApyPct) ?? ratePct(typeof row.aprPct === "number" ? aprToApyPct(row.aprPct) : row.aprPct)
      const textOf = (value: unknown) => (typeof value === "string" && value ? value : null)
      // A token amount as the Portfolio's Balance reads it; none held is "—", never "0.00 GHO".
      const amountText = (amount: unknown, symbol: string) =>
        typeof amount === "number" && Number.isFinite(amount) && amount > 0 ? maskAmount(holdingAmount(amount, symbol), hideAmounts) : null
      // A debt's amount arrives written ("1,234.56 USDC"): the same figure, in the Balance column's form.
      const owedText = (owed: unknown) => {
        const [, amount = "", symbol = ""] = /^([\d,.]+)\s+(\S+)$/.exec(textOf(owed) ?? "") ?? []
        return symbol ? amountText(Number(amount.replace(/,/g, "")), symbol) : null
      }
      const stakeTicker = (symbol: string) => (/^stk/i.test(symbol) ? symbol : `stk${formatTokenDisplaySymbol(symbol)}`)
      type Holding = { balance: string | null; links: AskAIHoldingLinks; walletToken?: string; noRate?: boolean }
      const named = (
        rows: Record<string, unknown>[] | null,
        type: (row: Record<string, unknown>) => string,
        holding: (row: Record<string, unknown>, label: string) => Holding,
        sign = 1,
      ) =>
        (rows ?? []).flatMap((row) => {
          const label = typeof row.symbol === "string" ? row.symbol : typeof row.pair === "string" ? row.pair : null
          const value = typeof row.valueUsd === "number" ? row.valueUsd : typeof row.collateralUsd === "number" ? row.collateralUsd - Number(row.debtUsd ?? 0) : null
          if (!label || value == null || !Number.isFinite(value)) return []
          const { noRate, ...held } = holding(row, label)
          const rate = noRate ? null : rateOf(row)
          const premium = rate && typeof row.riskPremiumPct === "number" && Number.isFinite(row.riskPremiumPct) && row.netApyPct == null ? row.riskPremiumPct : undefined
          return [{ label, type: type(row), value: sign * value, rate, premium, ...held }]
        })
      const debts = (rawBorrow ?? []).filter((row) => row.state === "debt")
      const debtAsset = (row: Record<string, unknown>) => textOf(row.assetId) ?? String(row.symbol ?? "").toLowerCase()
      const debtOf = (marketId: string) => {
        const debt = debts.find((row) => row.marketId === marketId)
        return debt ? { asset: debtAsset(debt) } : undefined
      }
      const inMarket = (row: Record<string, unknown>, links: (marketId: string) => AskAIHoldingLinks) => {
        const marketId = textOf(row.marketId)
        return marketId ? links(marketId) : {}
      }
      const listed = [
        ...named(rawLend, () => "Earn", (row, symbol) => ({ balance: amountText(row.amount, symbol), links: earnLinks(symbol) })),
        ...named(
          (rawBorrow ?? []).filter((row) => row.state !== "debt"),
          (row) => (typeof row.venue === "string" ? `Collateral · ${row.venue}` : "Collateral"),
          (row, pair) => ({ balance: null, links: inMarket(row, (marketId) => collateralLinks(marketId, pair, debtOf(marketId))) }),
        ),
        ...named(debts, () => "Debt", (row) => ({ balance: owedText(row.owed), links: inMarket(row, (marketId) => debtLinks(marketId, debtAsset(row))) }), -1),
        // A loop's APY is its Net APY, which the read does not hold: its borrow APY is not the position's.
        ...named(
          rowsFor("loops"),
          (row) => (typeof row.leverage === "number" ? `Leverage · ${formatMultiple(row.leverage)}` : "Leverage"),
          (row, pair) => ({ balance: null, links: inMarket(row, (marketId) => loopLinks(marketId, pair)), noRate: true }),
        ),
        ...named(rowsFor("umbrella"), () => "Umbrella", (row, symbol) => ({ balance: amountText(row.amount, stakeTicker(symbol)), links: umbrellaLinks(symbol) })),
        ...named(rawLiquid, () => "Wallet", (row, symbol) => ({
          balance: amountText(row.amount, formatTokenDisplaySymbol(symbol)),
          links: walletLinks(symbol),
          walletToken: symbol,
        })),
        // The LPs the wallet holds and has not pledged: part of the net value, so part of what it holds.
        // Its venue on the grey line, as a pledged LP's: two pools of one pair ("crvUSD / USDC") never read the same.
        ...named(
          rowsFor("unpledgedLps"),
          (row) => (typeof row.venue === "string" ? `Wallet LP · ${row.venue}` : "Wallet LP"),
          (row) => ({ balance: null, links: inMarket(row, walletLpLinks) }),
        ),
        ...unlistedLps(p),
      ]
      // The Portfolio's columns: Asset (its kind on the line under it), APY, Balance and Value, a dash where the read has no figure.
      const positions = listed.map((row, index) => ({
        id: `position-${index}`,
        icons: marketIcons(row.label.replace(/^.*·\s*/, "")),
        cells: [row.label, row.type, row.rate ?? "—", row.balance ?? "—", usd(row.value) ?? ""],
        ...(row.rate && row.premium !== undefined ? { premiums: { 2: row.premium } } : {}),
        ...(row.links.href ? { href: row.links.href } : {}),
        ...(row.links.button ? { button: row.links.button } : {}),
        ...("walletToken" in row && row.walletToken ? { walletToken: row.walletToken } : {}),
      }))
      const health = typeof p.lowestHealthFactor === "number" && Number.isFinite(p.lowestHealthFactor) ? fixedDigits(p.lowestHealthFactor, 2) : null
      const metrics = [
        metricOf("Net value", usd(t.netValueUsd)),
        ...(positions.length ? [metricOf("Borrowed", usd(t.totalDebtUsd)), metricOf("Health factor", health)] : []),
      ].filter((metric): metric is AskAIMetric => metric !== null)
      return table(
        "portfolio",
        p.simulated === true ? "Your Sandbox portfolio" : "Your Avana portfolio",
        positions.length ? [...ASK_AI_HOLDINGS_COLUMNS] : ["Product", "Value"],
        positions.length ? positions : productRows,
        metrics,
      )
    }
    case "engine_snapshot": {
      const sum = asObject(p.summary)
      const days = typeof sum.lendProjectionDays === "number" ? sum.lendProjectionDays : null
      return compact("position_risk", "Engine projection", [
        metricOf(days ? `Projected yield (${days}d)` : "Projected yield", usd(sum.lendProjectedYieldUsd)),
        metricOf("Earned so far", usd(sum.lendEarnedUsd)),
        metricOf("Lend principal", usd(sum.lendPrincipalUsd)),
      ])
    }
    case "borrow_capacity": {
      const c = asObject(p.capacity)
      return compact("borrow_capacity", "Borrow capacity", [
        metricOf("Available to borrow", usd(c.availableBorrowCapacityUsd)),
        metricOf("Health factor", healthFactor(c.healthFactor)),
        metricOf("Borrowed", usd(c.totalBorrowedUsd)),
        metricOf("Total capacity", usd(c.borrowCapacityUsd)),
        metricOf("Collateral", usd(c.collateralValueUsd)),
        metricOf("Current LTV", pct(c.currentLtv)),
      ])
    }
    case "position_risk": {
      const b = asObject(asObject(p.engine).borrow)
      // One position the answer is about (the one named, else the closest to liquidation): its own figures, never the account's.
      const focus = riskFocusOf(p, question)
      if (focus) {
        const card = compact("position_risk", "Position risk", [
          metricOf("Collateral", usd(focus.collateralUsd)),
          metricOf("Debt", usd(focus.debtUsd)),
          focus.availableUsd === undefined ? null : metricOf("Available to borrow", usd(focus.availableUsd)),
        ])
        return card ? { ...card, position: focus.position } : null
      }
      // No one position: the account's totals, named as totals.
      return compact("position_risk", "Position risk", [
        metricOf("Lowest health factor", healthFactor(b.healthFactor)),
        metricOf("Current LTV", pct(b.currentLtv)),
        metricOf("Total collateral", usd(b.collateralValueUsd)),
        metricOf("Total debt", usd(b.totalBorrowedUsd)),
        metricOf("Available to borrow", usd(b.availableBorrowCapacityUsd)),
      ])
    }
    case "simulate_borrow": {
      const s = asObject(p.simulation)
      const cur = asObject(s.current)
      const proj = asObject(s.projected)
      const interest = asObject(p.interestProjection)
      const interestDays = typeof interest.days === "number" ? ` (${interest.days}d)` : ""
      return compact("position_risk", "Borrow simulation", [
        metricOf("Health factor", healthFactor(cur.healthFactor), healthFactor(proj.healthFactor)),
        metricOf("Risk level", typeof s.riskLevel === "string" ? capitalized(s.riskLevel) : null),
        metricOf("LTV", pct(cur.ltv), pct(proj.ltv)),
        metricOf("Remaining capacity", usd(s.remainingBorrowCapacityUsd)),
        metricOf("Additional borrow", usd(p.additionalBorrowAmount)),
        metricOf(`Interest on additional borrow${interestDays}`, usd(interest.incrementalInterestUsd)),
        metricOf(`Interest on total post-borrow debt${interestDays}`, usd(interest.totalProjectedInterestUsd)),
      ])
    }
    case "stress_position": {
      // The wallet's own positions with the scenario applied (askAI sandboxStress): health factor before → after.
      const stress = asObject(p.stress)
      if (Array.isArray(stress.positions)) {
        const scenarioOf = (source: Record<string, unknown>) =>
          (Array.isArray(source.shocks) ? source.shocks : [])
            .map(asObject)
            .map((shock) => `${String(shock.symbol)} ${Number(shock.changePct) > 0 ? "+" : ""}${Number(shock.changePct)}%`)
            .join(", ")
        const finite = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null)
        const shownFor = (source: Record<string, unknown>) => {
          const positions = (Array.isArray(source.positions) ? source.positions : []).map(asObject)
          const moved = positions.filter((row) => row.exposed === true)
          const rows = (moved.length ? moved : positions).map((row, index) => ({
            id: `stress-${index}`,
            icons: marketIcons(stressPairOf(String(row.where ?? ""))),
            health: [finite(row.healthFactorBefore), finite(row.healthFactorAfter)] as [number | null, number | null],
            cells: [
              String(row.where ?? "Position"),
              // A position with no debt has no health factor to move: "∞ → ∞" read as a figure.
              row.healthFactorBefore == null && row.healthFactorAfter == null
                ? "No debt"
                : `${healthFactor(row.healthFactorBefore) ?? "∞"} → ${healthFactor(row.healthFactorAfter) ?? "∞"}`,
              // To the cent on every row, as the app's other money cards: one card never mixes "$10.53K" with "$9,021.18".
              [row.collateralUsd, row.collateralAfterUsd].map((value) => usd(value) ?? "$0.00").join(" → "),
              row.liquidated === true
                ? "Liquidated"
                : typeof row.liquidationFallPct === "number"
                  ? `${String(row.liquidationFallOf ?? "")} −${row.liquidationFallPct}%`
                  : "—",
            ],
          }))
          const metrics = [
            metricOf("Lowest health factor", healthFactor(source.lowestHealthFactorBefore ?? null), healthFactor(source.lowestHealthFactorAfter ?? null)),
            metricOf("Positions that move", `${moved.length} of ${positions.length}`),
          ].filter((metric): metric is AskAIMetric => metric !== null)
          return { rows, metrics }
        }
        const scenario = scenarioOf(stress)
        const { rows, metrics } = shownFor(stress)
        const card = table("position_risk", scenario ? `Stress test · ${scenario}` : "Stress test", ["Position", "Health factor", "Collateral", "Liquidation at"], rows, metrics)
        const steps = (Array.isArray(stress.steps) ? stress.steps : [])
          .map(asObject)
          .map((step) => ({ pct: Number(step.pct), label: scenarioOf(step), ...shownFor(step) }))
        return card && steps.length > 1 ? { ...card, steps } : card
      }
      const s = asObject(p.simulation)
      const cur = asObject(s.current)
      const proj = asObject(s.projected)
      const liquidatable = s.liquidatable
      // "Would I get liquidated?" is the question; the scenario is the input.
      return compact("position_risk", "Stress test", [
        metricOf("Liquidatable", liquidatable === true ? "Yes" : liquidatable === false ? "No" : null),
        metricOf("Health factor", healthFactor(cur.healthFactor), healthFactor(proj.healthFactor)),
        metricOf("LTV", pct(cur.ltv), pct(proj.ltv)),
        metricOf("Collateral", usd(cur.collateralValueUsd), usd(proj.collateralValueUsd)),
        metricOf("Scenario change", pct(s.weightedCollateralChange)),
      ])
    }
    case "market": {
      // Other protocols' cached rows (Aave on Avalanche, Base...) are mainnet figures from other networks: they join the card only when the question names that protocol, marked as reference (a Sepolia "Find markets" answer listed four mainnet Aave USDC markets).
      const asked = (question ?? "").toLowerCase()
      const providerData = (Array.isArray(p.providerData) ? p.providerData : []).filter((entry) => {
        const result = asObject(entry)
        if (result.kind === "token_price" || !asked) return true
        const data = asObject(result.data)
        return [result.source, data.project, data.market]
          .filter((name): name is string => typeof name === "string" && name.length > 2)
          .some((name) => asked.includes(name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ")[0]!))
      })
      const markets = Array.isArray(p.markets) ? p.markets : []
      const pctApy = (value: unknown, suffix: string): string | null =>
        typeof value === "number" && Number.isFinite(value)
          ? `${formatPercent(value)}${suffix ? ` ${suffix}` : ""}`
          : null
      const withPremium = (rate: string | null, premium: unknown, range?: { min: unknown; max: unknown }): string | null => {
        if (!rate) return rate
        const rangeLabel =
          range && typeof range.min === "number" && typeof range.max === "number"
            ? riskPremiumRangeLabel({ minPct: range.min, maxPct: range.max })
            : null
        if (rangeLabel) return `${rate} ${rangeLabel}`
        const added = typeof premium === "number" && premium >= 0.005 ? formatPercent(premium, { sign: true }) : null
        return added ? `${rate} ${added}` : rate
      }
      type MarketRow = NonNullable<AskAIFinancialResult["rows"]>[number] & { symbol: string; score: number; isPrice: boolean; isEarn?: boolean }
      const candidates: MarketRow[] = []
      const NONE = "No data"
      const showRisk = providerData.some((entry) => {
        const data = asObject(asObject(entry).data)
        return [data.maxLtvPct, data.liquidationThresholdPct, data.supplyCap, data.borrowCap].some(
          (value) => typeof value === "number",
        )
      })
      const riskCells = (data: Record<string, unknown>) =>
        showRisk
          ? [
              pctApy(data.maxLtvPct, "") ?? NONE,
              pctApy(data.liquidationThresholdPct, "") ?? NONE,
              typeof data.supplyCap === "number" ? formatTokenAmount(data.supplyCap, undefined, { compact: true }) : NONE,
              typeof data.borrowCap === "number" ? formatTokenAmount(data.borrowCap, undefined, { compact: true }) : NONE,
              Array.isArray(data.eModes)
                ? data.eModes
                    .map((mode) => String(asObject(mode).label ?? ""))
                    .filter(Boolean)
                    .join(", ") || NONE
                : NONE,
            ]
          : []
      const spokeFigures = (p.simulated === true || p.pageRows === true) && markets.some((entry) => typeof asObject(entry).kind === "string")
      const NOT_APPLICABLE = "—"
      // Two decimals, as the Spoke distribution table writes them ($4.97M borrowed of a $7.16M draw cap).
      const spokeUsd = (value: unknown) =>
        typeof value === "number" && Number.isFinite(value) ? formatActionUsd(value, { compact: true }) : NOT_APPLICABLE
      const marketRows = markets.map(asObject)
      const isEarnRow = (m: Record<string, unknown>) => m.kind === "earn" || m.scope === "lend"
      const isLoopRow = (m: Record<string, unknown>) => m.kind === "loop" || m.scope === "multiply"
      const otherRows = providerData.some((entry) => asObject(entry).kind !== "token_price")
      const leverageOf = (m: Record<string, unknown>) =>
        typeof m.targetLeverage === "number" && Number.isFinite(m.targetLeverage) ? formatMultiple(m.targetLeverage) : null
      const marketRowBase = (m: Record<string, unknown>, index: number) => {
        const label = String(m.symbol ?? m.name ?? m.slug ?? "Market")
        const slug = typeof m.slug === "string" && /^[a-z0-9:_-]+$/i.test(m.slug) ? m.slug : null
        const action = !slug
          ? undefined
          : isEarnRow(m)
            ? ({ product: "lend", kind: "deposit", marketId: slug } as const)
            : isLoopRow(m)
              ? ({ product: "loop", kind: "loop", marketId: slug } as const)
              : undefined
        return { id: `market-mkt-${index}`, icons: marketIcons(label), href: marketHref(m), label, ...(action ? { action } : {}) }
      }
      if (marketRows.length > 0 && !otherRows && marketRows.every(isEarnRow)) {
        const earnRows = marketRows
          .map((m, index) => {
            const { label, ...base } = marketRowBase(m, index)
            return {
              ...base,
              apy: typeof m.supplyApyPct === "number" ? m.supplyApyPct : Number.NEGATIVE_INFINITY,
              cells: [
                label,
                withPremium(pctApy(m.supplyApyPct, ""), m.riskPremiumPct) ?? NOT_APPLICABLE,
                formatCompactUsd(m.suppliedUsd ?? m.tvlUsd) ?? NOT_APPLICABLE,
                pctApy(m.utilizationPct, "") ?? NOT_APPLICABLE,
              ],
            }
          })
          .sort((a, b) => b.apy - a.apy)
          .map(({ apy: _apy, ...row }) => row)
        return table("market", "Earn rates", ...withoutEmptyColumns(["Asset", "Deposit APY", "Deposits", "Utilization"], earnRows))
      }
      if (marketRows.length > 0 && !otherRows && marketRows.every(isLoopRow)) {
        const loopRows = marketRows.map((m, index) => {
          const { label, ...base } = marketRowBase(m, index)
          return {
            ...base,
            cells: [
              label,
              pctApy(m.netApyPct ?? m.apyPct, "") ?? NOT_APPLICABLE,
              leverageOf(m) ?? NOT_APPLICABLE,
              withPremium(pctApy(m.borrowApyPct, ""), m.riskPremiumPct) ?? NOT_APPLICABLE,
              // The Loop page's Max LTV, as the rows carry it (already derived from the factor and threshold, so the words agree).
              typeof m.maxLtvPct === "number" && Number.isFinite(m.maxLtvPct) ? `${shownMaxLtvPct(m.maxLtvPct)}%` : NOT_APPLICABLE,
              // The Loop page's section ("Stable Leverage") where the row names it, as the list groups them.
              String(m.category ?? m.venueLabel ?? m.hubLabel ?? "Avana"),
            ],
          }
        })
        return table("market", "Leverage rates", ...withoutEmptyColumns(["Market", "Net APY", "Leverage", "Borrow APY", "Max LTV", marketRows.some((m) => typeof m.category === "string") ? "Category" : "Venue"], loopRows))
      }
      markets.forEach((entry, index) => {
        const m = asObject(entry)
        const label = String(m.symbol ?? m.name ?? m.slug ?? "Market")
        const loopLeverage = isLoopRow(m) ? leverageOf(m) : null
        const loopRate = loopLeverage ? pctApy(m.netApyPct ?? m.apyPct, `at ${loopLeverage}`) : null
        // A Borrow Spoke's rate as the Borrow list shows it: the APY, then its risk premium's "+X%". A chain answer saved before rows carried the APY: its APR read as the APY the pages quote, never as "borrow".
        const borrowSuffix = isLoopRow(m) ? "borrow APY" : "APY"
        const borrowApy =
          pctApy(m.borrowApyPct, borrowSuffix) ??
          (typeof m.borrowAprPct === "number" && Number.isFinite(m.borrowAprPct)
            ? pctApy(borrowApyPct(m.borrowAprPct), borrowSuffix)
            : null)
        // A Borrow row against a collateral costs its borrow APY and that collateral's premium: the LP market's fee APY beside it is the market's, never the token's ("GHO 7.02% fee APY").
        const borrowRate = m.kind === "borrow" ? withPremium(borrowApy, m.riskPremiumPct, { min: m.riskPremiumMinPct, max: m.riskPremiumMaxPct }) : null
        const rate =
          loopRate ??
          borrowRate ??
          // A collateral market's yield is its LP fee APR, never a deposit APY.
          pctApy(m.lpFeeApyPct ?? (typeof m.lpFeeAprPct === "number" ? aprToApyPct(m.lpFeeAprPct) : undefined), "fee APY") ??
          withPremium(pctApy(m.supplyApyPct, "APY"), m.riskPremiumPct) ??
          withPremium(borrowApy, m.riskPremiumPct, { min: m.riskPremiumMinPct, max: m.riskPremiumMaxPct }) ??
          pctApy(m.apyPct, "APY") ??
          NONE
        const venue = String(m.venueLabel ?? m.hubLabel ?? "Avana")
        candidates.push({
          symbol: `${label.toLowerCase()}|${String(m.slug ?? index)}`,
          isPrice: false,
          isEarn: isEarnRow(m),
          score: 2 + (rate === NONE ? 0 : 1),
          id: `market-mkt-${index}`,
          icons: marketIcons(label),
          href: marketHref(m),
          cells: spokeFigures
            ? [
                label,
                rate,
                // A token against a collateral: what it has borrowed on its Spoke, never the LP market's Total Borrowed on every token's row.
                spokeUsd(m.collateral && m.kind === "borrow" ? m.assetBorrowedUsd : m.borrowedUsd),
                venue,
              ]
            : // A Loop has no TVL of its own on a chain: its cell is not applicable, never "No data".
              [label, rate, formatCompactUsd(m.tvlUsd) ?? (isLoopRow(m) ? NOT_APPLICABLE : NONE), venue, ...riskCells(m)],
        })
      })
      providerData.forEach((entry, index) => {
        const result = asObject(entry)
        const data = asObject(result.data)
        const label = String(data.symbol ?? data.pool ?? data.name ?? result.key ?? "Market")
        const isPrice = result.kind === "token_price"
        const rate =
          // An Aave reserve's supply rate is its deposit APY, in the app's own word (never "supply").
          formatUsd(data.priceUsd) ?? pctApy(data.apyPct, "APY") ?? pctApy(data.supplyApyPct, "deposit APY") ?? NONE
        const size =
          formatCompactUsd(data.tvlUsd) ?? formatCompactUsd(data.sizeUsd) ?? formatCompactUsd(data.availableLiquidityUsd) ?? NONE
        candidates.push({
          symbol: result.kind === "lending_market" ? String(result.key) : label.toLowerCase(),
          isPrice,
          score: (isPrice ? 0 : 2) + (rate === NONE ? 0 : 1),
          id: `market-pd-${index}-${String(result.key ?? label)}`,
          icons: marketIcons(label),
          ...(isPrice ? {} : { tag: "Reference" }),
          cells: [
            label,
            rate,
            size,
            result.source === "aave" ? String(data.market ?? "Aave").replace(/^AaveV(\d)/, "Aave v$1 ") : String(data.project ?? result.source ?? "Avana"),
            ...riskCells(data),
          ],
        })
      })
      const bySymbol = new Map<string, MarketRow>()
      for (const candidate of candidates) {
        const existing = bySymbol.get(candidate.symbol)
        if (!existing || candidate.score > existing.score) bySymbol.set(candidate.symbol, candidate)
      }
      let rows = Array.from(bySymbol.values())
      if (rows.some((row) => !row.isPrice)) rows = rows.filter((row) => !row.isPrice)
      if (spokeFigures) {
        const own = rows.filter((row) => row.id.startsWith("market-mkt-"))
        const spokes = own.some((row) => !row.isEarn) ? own.filter((row) => !row.isEarn) : own
        const plain = spokes.map(({ symbol: _symbol, score: _score, isPrice: _isPrice, isEarn: _isEarn, ...row }) => row)
        // One asset across many Spokes: the Spoke is what tells the rows apart, so it names them.
        const oneAsset = plain.length > 1 && new Set(plain.map((row) => row.cells[0])).size === 1
        const built = table(
          "market",
          "Market results",
          ...withoutEmptyColumns(
            oneAsset ? ["Market", "Rate", "Borrowed"] : ["Market", "Rate", "Borrowed", "Venue"],
            oneAsset ? plain.map((row) => ({ ...row, venue: row.cells[3]!, cells: [row.cells[3]!, row.cells[1]!, row.cells[2]!] })) : plain,
          ),
        )
        return built && oneAsset ? { ...built, asset: plain[0]!.cells[0]! } : built
      }
      return table(
        "market",
        "Market results",
        ...withoutEmptyColumns(
          [
            "Market",
            rows.every((row) => row.isPrice) ? "Price" : "Rate",
            "TVL",
            "Venue",
            ...(showRisk ? ["Max LTV", "Liq. threshold", "Deposit cap", "Borrow cap", "eMode"] : []),
          ],
          rows.map(({ symbol: _symbol, score: _score, isPrice: _isPrice, isEarn: _isEarn, ...row }) => row),
        ),
      )
    }
    case "pool": {
      const providerData = Array.isArray(p.providerData) ? p.providerData : []
      const rows = providerData.map((entry, index) => {
        const result = asObject(entry)
        const data = asObject(result.data)
        return {
          id: `pool-${index}`,
          cells: [
            String(data.symbol ?? data.pool ?? asObject(p.market).symbol ?? "Pool"),
            formatCompactUsd(data.tvlUsd) ?? formatCompactUsd(data.liquidityUsd) ?? "No data",
            typeof data.apyPct === "number" ? formatPercent(data.apyPct) : "No data",
            String(data.project ?? result.source ?? "Avana"),
          ],
          icons: marketIcons(String(data.symbol ?? data.pool ?? asObject(p.market).symbol ?? "")),
        }
      })
      return table("pool", "Pool metrics", ["Pool", "TVL", "APY", "Venue"], rows)
    }
    default:
      return null
  }
}

/** Starts a chat on this network, in a project when one is given; a backend from before chats carried a network refuses the argument, so it goes without. */
async function createThreadOn<R>(
  create: (args: { network?: "sandbox" | "sepolia"; projectId?: Id<"askAIProjects"> }) => Promise<R>,
  network: "sandbox" | "sepolia",
  projectId?: string | null,
): Promise<R> {
  try {
    return await create(projectId ? { network, projectId: projectId as Id<"askAIProjects"> } : { network })
  } catch (error) {
    if (projectId) return await createThreadOn(create, network)
    if (!/ArgumentValidationError|extra field|Validator error/i.test(error instanceof Error ? error.message : String(error))) throw error
    return await create({})
  }
}

const assistantMetadata = () => ({
  unstable_state: null,
  unstable_annotations: [],
  unstable_data: [],
  steps: [],
  custom: {},
})
function streamedProposals(parts: unknown): ThreadAssistantMessagePart[] {
  if (!Array.isArray(parts)) return []
  return parts.flatMap((part): ThreadAssistantMessagePart[] => {
    const p = asObject(part)
    if (p.type !== "tool-propose_action" && p.type !== "tool-propose_swap") return []
    const proposal = asProposal(p.output)
    return proposal ? [{ type: "data", name: "action-proposal", data: proposal }] : []
  })
}

export function markStoppedAnswer(messages: readonly ThreadMessage[], promptMessageIds?: string | readonly string[]): readonly ThreadMessage[] {
  const ids = typeof promptMessageIds === "string" ? [promptMessageIds] : (promptMessageIds ?? [])
  return ids.reduce((marked, id) => markAnswer(marked, id, { type: "incomplete", reason: "cancelled" }), messages)
}

/** Resume going on from a stopped answer: its words so far read as the answer being written, never as stopped. */
export function markResumingAnswer(messages: readonly ThreadMessage[], promptMessageId?: string): readonly ThreadMessage[] {
  return markAnswer(messages, promptMessageId, { type: "running" })
}

function markAnswer(
  messages: readonly ThreadMessage[],
  promptMessageId: string | undefined,
  status: { type: "incomplete"; reason: "cancelled" } | { type: "running" },
): readonly ThreadMessage[] {
  if (!promptMessageId) return messages
  const promptIndex = messages.findIndex((message) => message.role === "user" && message.id === promptMessageId)
  if (promptIndex < 0) return messages
  const nextQuestion = messages.findIndex((message, index) => index > promptIndex && message.role === "user")
  const end = nextQuestion < 0 ? messages.length : nextQuestion
  return messages.map((message, index) =>
    index > promptIndex && index < end && message.role === "assistant" && message.status?.type === "incomplete"
      ? ({ ...message, status } as ThreadMessage)
      : message,
  )
}

export function hasMarkdownTable(text: string): boolean {
  return /^\s*\|?[^\n|]*\|[^\n]*\n\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/m.test(text)
}

/** The reply without the tables it wrote: used where the app shows its own table for the same rows. */
export function withoutMarkdownTables(text: string): string {
  const lines = text.split("\n")
  const kept: string[] = []
  for (let index = 0; index < lines.length; index++) {
    if (hasMarkdownTable(lines.slice(index, index + 2).join("\n"))) {
      index += 1
      while (index + 1 < lines.length && lines[index + 1]!.includes("|")) index += 1
      continue
    }
    kept.push(lines[index]!)
  }
  return kept.join("\n").replace(/\n{3,}/g, "\n\n").trim()
}

export function persistedAssistantParts(
  messageId: string,
  written: string,
  rich?: PersistedRichParts,
  question?: string,
  streamedParts?: unknown,
  hideAmounts = false,
) {
  const steps = toolStepsFromParts(streamedParts)
  // Asked what they hold, the app's own holdings table shows, one row a holding, and never a second one in the reply.
  const listsHoldings =
    hasMarkdownTable(written) &&
    portfolioCardFor(question).show &&
    (rich?.financialResults ?? []).some((entry) => entry.kind === "portfolio" && buildFinancialCard("portfolio", entry.payload, question, { hideAmounts })?.rows?.length)
  // A table of an LP's venues shows what each has left to lend and the LP pledged there, from the rows it was written from.
  const text = withVenueFigures((listsHoldings && withoutMarkdownTables(written)) || written, rich?.financialResults)
  // How the model worked it out (only when it thought), the multi-step plan, then the steps it ran, above the words.
  const reasoning = reasoningFromParts(streamedParts, rich?.thoughtMs ?? undefined)
  const plan = planStepsFrom(rich?.plan, steps, true)
  const parts: ThreadAssistantMessagePart[] = [
    ...(reasoning ? [{ type: "data" as const, name: "reasoning", data: reasoning }] : []),
    ...(plan.length ? [{ type: "data" as const, name: "plan", data: plan }] : []),
    ...(steps.length ? [{ type: "data" as const, name: "tool-activity", data: steps }] : []),
    { type: "text", text },
  ]
  const persistedProposal = rich?.financialResults?.some((e) => e.kind === "action" || e.kind === "swap")
  if (!persistedProposal) parts.push(...streamedProposals(streamedParts))
  if (rich?.retrievalChunks?.length) {
    parts.push({
      type: "data",
      name: "retrieval",
      data: {
        query: rich.tool?.query ?? "Avana",
        chunks: rich.retrievalChunks.map((chunk, index) => ({
          id: `${messageId}-chunk-${index}`,
          source: chunk.title,
          locator: chunk.locator,
          score: typeof chunk.score === "number" ? chunk.score : 0,
          text: chunk.text,
        })),
      },
    })
  }
  if (rich?.sources?.length) parts.push({ type: "data", name: "sources", data: rich.sources })
  // A pie, area, radar or scatter chart the question asks for, drawn from the reads saved with the answer; an area
  // chart takes the place of the line chart it is drawn from.
  const answerCharts = answerChartsFor(question, rich as Parameters<typeof answerChartsFor>[1], { hideAmounts })
  const areaFrom = new Set(answerCharts.flatMap((chart) => (chart.kind === "area" ? [chart.from] : [])))
  if (rich?.visual && !areaFrom.has("visual"))
    parts.push({ type: "data", name: rich.visual.kind === "aave_apy" ? "aave-apy" : "chart", data: rich.visual })
  const wroteOwnTable = hasMarkdownTable(text)
  let proposalIndex = 0
  for (const entry of rich?.financialResults ?? []) {
    const payload = asObject(entry.payload)
    const providerData = Array.isArray(payload.providerData) ? payload.providerData : []
    const isSingleTokenPrice =
      entry.kind === "market" && providerData.length === 1 && asObject(providerData[0]).kind === "token_price"
    if (rich?.visual && isSingleTokenPrice) continue
    const portfolioCard = entry.kind === "portfolio" ? portfolioCardFor(question) : null
    if (portfolioCard && !portfolioCard.show) continue
    if (entry.kind === "action" || entry.kind === "swap") {
      const index = proposalIndex++
      const proposal = asProposal(entry.payload)
      const outcome = rich?.proposalOutcomes?.[String(index)]
      if (proposal && !cardCannotRun(proposal, outcome))
        parts.push({ type: "data", name: "action-proposal", data: { ...proposal, saved: { messageId, index, ...(outcome ? { outcome } : {}) } } })
      continue
    }
    const built = buildFinancialCard(entry.kind, entry.payload, question, { hideAmounts })
    if (built && entry.kind === "market" && (isUnrelatedLoopCard(built, text) || answersWithLink(question, text))) continue
    const card =
      built && entry.kind === "market" && built.columns && built.rows
        ? { ...built, rows: rowsTheQuestionNeeds(built.columns, built.rows, question, text) }
        : built
    // A market card takes the place of the table the reply wrote when it lists every market that table names; the
    // governance card when it holds every proposal that table names, so its Yes/No and vote columns always show.
    const replaces =
      wroteOwnTable &&
      Boolean(card?.rows?.length) &&
      (entry.kind === "market"
        ? coversTables(text, card!.rows!, card!.columns!.length)
        : entry.kind === "aave_governance" && coversProposals(text, card!.rows!, card!.columns!.length))
    if (card?.rows?.length && wroteOwnTable && !replaces) continue
    if (card && replaces) parts.push({ type: "data", name: "financial-result", data: { ...card, replacesTable: true } })
    else if (card) parts.push({ type: "data", name: "financial-result", data: card })
  }
  // Deterministic mode-run cards render only when the flag is on, so a stray persisted run can never surface in the default experience.
  if (rich?.modeRun && askAiModeRunsEnabled() && shouldBuildModeRunForTurn(rich.modeRun.queryText))
    parts.push({ type: "data", name: "mode-run", data: rich.modeRun })
  for (const widget of rich?.widgets ?? [])
    if (isPriceChartWidget(widget) && !areaFrom.has("price")) parts.push({ type: "data", name: "price-chart", data: widget })
  // A comparison's bars give way to a table of the same figures: the reply's own, or a card's rows.
  const showsTable =
    wroteOwnTable ||
    parts.some((part) => {
      const rows = part.type === "data" && part.name === "financial-result" ? asObject(part.data).rows : null
      return Array.isArray(rows) && rows.length > 0
    })
  for (const chart of chartsBesideTables(answerCharts, showsTable)) parts.push({ type: "data", name: "answer-chart", data: chart })
  return parts
}

export function AskAIPageClient({
  onActiveTitleChange,
  onReadyChange,
}: {
  onActiveTitleChange?: (title: string | null) => void
  onReadyChange?: (ready: boolean) => void
} = {}) {
  // Both side panels start closed on every screen: the person opens them.
  const [threadsOpen, setThreadsOpen] = useState(false)
  const [panelOpen, setPanelOpen] = useState(false)
  // This component is mounted client-only (gated on useHydrated in ask-page-client), so reading sessionStorage in the initializer is safe and restores the active thread on the first paint.
  const [urlChat, setUrlChat] = useState(() => (typeof window === "undefined" ? null : chatFromUrl(window.location.search)))
  const [activeThreadId, setActiveThreadId] = useState<string | null>(() => {
    if (typeof window === "undefined") return null
    const stored = storedActiveThread()
    return urlChat ?? stored
  })
  const pendingActiveThreadRef = useRef<string | null>(null)
  const [draftThread, setDraftThread] = useState(() => activeThreadId === null)
  const activeThreadIdRef = useRef<string | null>(activeThreadId)
  const pushAddressRef = useRef(false)
  const viewRef = useRef(0)
  const [pendingTurn, setPendingTurn] = useState<PendingTurn | null>(null)
  const stoppedSendRef = useRef<string | null>(null)
  const [localImages, setLocalImages] = useState<Record<string, string[]>>({})
  const localImagesRef = useRef(localImages)
  localImagesRef.current = localImages
  const [localFiles, setLocalFiles] = useState<Record<string, AskAIFileChip[]>>({})
  const localFilesRef = useRef(localFiles)
  localFilesRef.current = localFiles
  useEffect(
    () => () => {
      const urls = [
        ...Object.values(localImagesRef.current).flat(),
        ...Object.values(localFilesRef.current).flatMap((files) => files.map((file) => file.url)),
      ]
      for (const url of new Set(urls)) URL.revokeObjectURL(url)
    },
    [],
  )
  const [panelProposal, setPanelProposal] = useState<AskAIProposal | null>(null)
  const closePanelProposal = useCallback(() => setPanelProposal(null), [])
  const askNetwork: "sandbox" | "sepolia" = useIsSandbox() ? "sandbox" : "sepolia"
  const askNetworkRef = useRef(askNetwork)
  askNetworkRef.current = askNetwork
  const askProjects = useAskAIProjects(askNetwork)
  const { setDraftProject } = askProjects
  const { t } = useTranslation()
  const chatOptions = useAskAIChatOptions()
  const [chatDialog, setChatDialog] = useState<AskAIChatDialog | null>(null)
  const [chatNotice, setChatNotice] = useState<AskAIChatNotice | null>(null)
  const clearChatNotice = useCallback(() => setChatNotice(null), [])
  // One chat list on every network: a chat started in Sandbox shows on Sepolia too, and the other way round.
  const {
    results: threads,
    status: threadPageStatus,
    loadMore: loadMoreThreads,
  } = usePaginatedQuery(api.askAI.listPage, { status: "active" }, { initialNumItems: 30 })
  const {
    results: archivedThreads,
    status: archivedPageStatus,
    loadMore: loadMoreArchivedThreads,
  } = usePaginatedQuery(api.askAI.listPage, { status: "archived" }, { initialNumItems: 20 })
  const pinnedThreads = chatOptions.options?.pinned
  const openableThreads = useMemo(
    () => [...threads, ...askProjects.knownThreads, ...(pinnedThreads ?? [])],
    [threads, askProjects.knownThreads, pinnedThreads],
  )
  const resolvedActiveThreadId = openableThreads.some((thread) => thread.threadId === activeThreadId) ? activeThreadId : null
  const activeThread = openableThreads.find((thread) => thread.threadId === resolvedActiveThreadId)
  const activeThreadTitle = activeThread?.title ?? null
  const liveQuota = useQuery(api.askAI.quota, {})
  // A count read before today's reset is yesterday's: never "1 message left" with a reset already gone by.
  const quota = liveQuota ? currentAskAIQuota(liveQuota) : liveQuota
  const backendRef = useRef<"older" | "current" | "unknown">("unknown")
  backendRef.current = !liveQuota ? "unknown" : (liveQuota.sendShape ?? 0) >= 2 ? "current" : "older"
  // A market row's Loop section, borrowed token and page address go only to a backend that takes them (send shape 3).
  const rowLinksRef = useRef(false)
  rowLinksRef.current = (liveQuota?.sendShape ?? 0) >= 3
  // A collateral row's own asset figures go only to a backend that takes them (send shape 8).
  const assetFiguresRef = useRef(false)
  assetFiguresRef.current = (liveQuota?.sendShape ?? 0) >= 8
  // A message in an open chat names the network it is asked from (send shape 4): a chat started on the other network is answered for this one.
  const askedFromRef = useRef(false)
  askedFromRef.current = (liveQuota?.sendShape ?? 0) >= 4
  // A market's chart line, as its page draws it, goes only to a backend that takes it (send shape 5).
  const pageChartRef = useRef(false)
  pageChartRef.current = (liveQuota?.sendShape ?? 0) >= 5
  const openingChatRef = useRef<{ view: number; threadId: Promise<string | null> } | null>(null)
  const siwe = useLiveSiweToken()
  const walletProfile = useQuery(api.wallet.profiles.getMine, siwe?.wallet ? {} : "skip") as
    { preferences?: { name?: string; askAiLastThreadId?: string } } | null | undefined
  const savePreferences = useMutation(api.wallet.profiles.savePreferences)
  const lastViewedThreadId = walletProfile?.preferences?.askAiLastThreadId ?? null
  // The name this device last read greets at once; the live read replaces it, so the greeting never gains the name late.
  const keptName = useKeptProfileName(siwe?.wallet, { loaded: walletProfile !== undefined && walletProfile !== null, name: walletProfile?.preferences?.name ?? null })
  const displayName = walletProfile ? (walletProfile.preferences?.name ?? null) : (keptName?.name ?? null)
  // Sandbox always has its simulated wallet; elsewhere a viewer without a signed-in wallet is a guest.
  const sandbox = useIsSandbox()
  // Sandbox keeps its own name, as its Portfolio greeting reads it; a name Ask AI is given there is saved to it.
  const sandboxName = useSandboxProfileName(sandbox)
  const identity = useContext(AvanaIdentityContext)
  const hasSession = identity !== null
  // The chat list this tab last read for this wallet: coming back to Ask AI draws it at once while the live list loads.
  const listOwner = identity?.walletId ?? ""
  const keptThreads = threadPageStatus === "LoadingFirstPage" ? (keptThreadLists.get(listOwner) as typeof threads | undefined) : undefined
  useEffect(() => {
    if (threadPageStatus !== "LoadingFirstPage") keptThreadLists.set(listOwner, threads)
  }, [listOwner, threadPageStatus, threads])
  const walletConnectedRef = useRef(false)
  walletConnectedRef.current = Boolean(identity?.walletId) && (sandbox || Boolean(siwe?.wallet))
  const guest = !sandbox && !siwe?.wallet
  const [welcomeAtOnce] = useState(() => guest && !activeThreadId && !readAskAIReturning())
  const [returning] = useState(readAskAIReturning)
  const sandboxSnapshotRef = useRef<SandboxSnapshot | null>(null)
  const createThread = useMutation(api.askAI.create)
  const renameThread = useMutation(api.askAI.rename)
  const archiveThread = useMutation(api.askAI.archive)
  const unarchiveThread = useMutation(api.askAI.unarchive)
  const enqueueTurn = useMutation(api.askAI.enqueueTurn)
  const cancelQueuedTurn = useMutation(api.askAI.cancelQueuedTurn)
  const retryFailedTurn = useMutation(api.askAI.retryFailedTurn)
  const resumeStoppedTurn = useMutation(api.askAI.resumeStoppedTurn)
  const cancelRunningTurn = useMutation(api.askAI.cancelRunningTurn)
  const {
    results: loadedMessages,
    status: messagePageStatus,
    loadMore: loadMoreMessages,
  } = useUIMessages(
    api.askAI.messages,
    resolvedActiveThreadId ? { threadId: resolvedActiveThreadId } : "skip",
    { initialNumItems: 50, stream: true },
  )
  // A reply still streaming stays in the hook after its chat is left: a new chat showed it, stuck on "Still thinking…".
  const messageResults = resolvedActiveThreadId ? loadedMessages : NO_MESSAGES
  useEffect(() => {
    if (!sandbox || !messageResults?.length) return
    void applySandboxCheckinChanges(messageResults, Date.now(), resolvedActiveThreadId).catch(() => undefined)
  }, [messageResults, resolvedActiveThreadId, sandbox])
  const turnQueue = useQuery(
    api.askAI.turnQueue,
    resolvedActiveThreadId ? { threadId: resolvedActiveThreadId } : "skip",
  )
  // The rest fills in place, so nobody waits for it to type (S7-88): the open chat's messages over their skeleton, the archived chats, the quota.
  const selectionReady = draftThread || threads.length === 0 || Boolean(resolvedActiveThreadId)
  // A chat list that does not arrive never holds the whole page on its skeleton: past a short wait the page opens and the list shows it is still loading.
  const [listWaited, setListWaited] = useState(false)
  useEffect(() => {
    if (threadPageStatus !== "LoadingFirstPage") return
    const timer = window.setTimeout(() => setListWaited(true), ASK_AI_LIST_WAIT_MS)
    return () => window.clearTimeout(timer)
  }, [threadPageStatus])
  const initialDataReady = (threadPageStatus !== "LoadingFirstPage" || welcomeAtOnce || listWaited) && selectionReady
  const [hasInitialized, setHasInitialized] = useState(false)
  const contentReady = hasInitialized || initialDataReady

  useEffect(() => {
    if (initialDataReady) setHasInitialized(true)
  }, [initialDataReady])

  useEffect(() => {
    if (!contentReady) return
    resetAskAILoadingClock()
    onActiveTitleChange?.(activeThreadTitle && activeThreadTitle !== "New Chat" ? activeThreadTitle : null)
    onReadyChange?.(true)
  }, [activeThreadTitle, contentReady, onActiveTitleChange, onReadyChange])
  // The subscriber remounts per thread (keyed), so stale parts from a previous thread simply go unmatched (message ids are globally unique) until the new thread's parts load — no separate reset effect (which would race the child).
  const [messageParts, setMessageParts] = useState<AskAIMessagePartsRow[]>([])
  // The chat whose saved parts (and the thumbs given with them) were last read: until then a thumb keeps this device's note.
  const [partsThread, setPartsThread] = useState<string | null>(null)
  const onMessageParts = useCallback(
    (rows: AskAIMessagePartsRow[]) => {
      setMessageParts(rows)
      setPartsThread(resolvedActiveThreadId)
    },
    [resolvedActiveThreadId],
  )
  const richPartsByMessage = useMemo(
    () => new Map(messageParts.map((row) => [row.messageId, row.parts as PersistedRichParts | undefined])),
    [messageParts],
  )
  const feedbackByMessage = useMemo(
    () => new Map(messageParts.flatMap((row) => (row.feedback ? [[row.messageId, row.feedback] as const] : []))),
    [messageParts],
  )
  const feedbackRead = partsThread !== null && partsThread === resolvedActiveThreadId
  const [messageImages, setMessageImages] = useState<AskAIMessageImagesRow[]>([])
  const imagesByMessage = useMemo(() => messageImageUrls(messageImages), [messageImages])
  const filesByMessage = useMemo(() => messageFileChips(messageImages), [messageImages])

  useEffect(() => {
    if (threadPageStatus === "LoadingFirstPage") return
    if (resolvedActiveThreadId) {
      if (pendingActiveThreadRef.current === resolvedActiveThreadId) pendingActiveThreadRef.current = null
      return
    }
    if (draftThread && !activeThreadId) return
    if (activeThreadId && pendingActiveThreadRef.current === activeThreadId) return
    if (activeThreadId && activeThreadId === urlChat && threadPageStatus === "CanLoadMore") {
      loadMoreThreads(30)
      return
    }
    if (threadPageStatus === "LoadingMore") return
    activeThreadIdRef.current = null
    setActiveThreadId(null)
    setDraftThread(true)
  }, [activeThreadId, draftThread, loadMoreThreads, resolvedActiveThreadId, threadPageStatus, urlChat])
  useEffect(() => {
    if (!contentReady || (activeThreadId && !resolvedActiveThreadId)) return
    if (chatFromUrl(window.location.search) === resolvedActiveThreadId) return
    writeChatAddress(withChatInUrl(window.location.href, resolvedActiveThreadId), pushAddressRef.current)
    pushAddressRef.current = false
  }, [activeThreadId, contentReady, resolvedActiveThreadId])
  useEffect(() => {
    const onPopState = () => {
      if (!window.location.pathname.startsWith("/ask")) return
      const chat = chatFromUrl(window.location.search)
      if (chat === activeThreadIdRef.current) return
      viewRef.current += 1
      pushAddressRef.current = false
      pendingActiveThreadRef.current = null
      setPendingTurn(null)
      if (chat) setUrlChat(chat)
      setDraftThread(!chat)
      activeThreadIdRef.current = chat
      setActiveThreadId(chat)
    }
    window.addEventListener("popstate", onPopState)
    return () => window.removeEventListener("popstate", onPopState)
  }, [])
  const chatParam = chatFromUrl(useSearchParams()?.toString() ?? "")
  const lastChatParamRef = useRef(chatParam)
  useEffect(() => {
    if (chatParam === lastChatParamRef.current) return
    lastChatParamRef.current = chatParam
    if (!chatParam || chatParam === activeThreadIdRef.current) return
    setPendingTurn(null)
    setUrlChat(chatParam)
    setDraftThread(false)
    activeThreadIdRef.current = chatParam
    setActiveThreadId(chatParam)
  }, [chatParam])
  useEffect(() => {
    for (const key of NETWORK_ACTIVE_THREAD_KEYS) window.sessionStorage.removeItem(key)
    if (activeThreadId) window.sessionStorage.setItem(ACTIVE_THREAD_STORAGE_KEY, activeThreadId)
    else window.sessionStorage.removeItem(ACTIVE_THREAD_STORAGE_KEY)
  }, [activeThreadId])
  useEffect(() => {
    if (threadPageStatus === "LoadingFirstPage") return
    try {
      for (const key of ASK_AI_NETWORK_HAS_CHATS_KEYS) window.localStorage.removeItem(key)
      if (threads.length > 0) window.localStorage.setItem(ASK_AI_HAS_CHATS_KEY, "1")
      else window.localStorage.removeItem(ASK_AI_HAS_CHATS_KEY)
    } catch {
      // Storage can be blocked (private mode): the page then opens on the welcome.
    }
  }, [threadPageStatus, threads.length])
  useEffect(() => {
    if (!siwe?.wallet || !resolvedActiveThreadId || resolvedActiveThreadId === lastViewedThreadId) return
    const id = window.setTimeout(() => {
      void savePreferences({ preferences: { askAiLastThreadId: resolvedActiveThreadId } }).catch(() => undefined)
    }, 800)
    return () => window.clearTimeout(id)
  }, [lastViewedThreadId, resolvedActiveThreadId, savePreferences, siwe?.wallet])

  // What "@" in the input offers: the positions this page reads, and the network's markets as its pages list them.
  useEffect(() => {
    setAskAIMentionSource({
      positions: () => sandboxSnapshotRef.current,
      markets: async () => {
        const positions = sandboxSnapshotRef.current
        if (sandbox && positions && positions.source !== "wallet") return sandboxMarketRows("markets")
        return sandbox ? [] : chainMarketRows("markets", CHAIN_MARKET_READS)
      },
    })
    return () => setAskAIMentionSource(null)
  }, [sandbox])

  const displayPreferences = useOptionalDisplayPreferences()
  const hideAmounts = displayPreferences?.showDollarAmounts === false
  // The app's own figures in an answer (a card's values, a venue table's added columns) are written in the picked
  // currency, so they are written again when it or its rate changes.
  const shownCurrency = `${displayPreferences?.language ?? "EN"}:${displayPreferences?.currency ?? "USD"}:${displayPreferences?.ratesVersion ?? 0}`
  // The app's language and currency, and whether a name is set, go with each message to a backend that takes them
  // (send shape 7): Ask AI then offers to switch to the language written in, or asks a name (lib/askAI/personalTouch.ts).
  const askerRef = useRef<Asker | null>(null)
  askerRef.current =
    (liveQuota?.sendShape ?? 0) >= 7
      ? askerFor(
          displayPreferences?.language,
          displayPreferences?.currency,
          // A name still being read counts as set: it is never asked for while it loads.
          sandbox ? !sandboxName.loaded || Boolean(sandboxName.name || displayName) : walletProfile === undefined || Boolean(walletProfile?.preferences?.name),
        )
      : null
  const persistedMessages = useMemo<ThreadMessage[]>(() => {
    let lastQuestion: string | undefined
    return messageResults.flatMap((message): ThreadMessage[] => {
      const common = {
        id: message.id,
        content: [{ type: "text" as const, text: message.text }],
        createdAt: new Date(message._creationTime),
      }
      if (message.role === "user") {
        lastQuestion = message.text
        const stored = imagesByMessage.get(message.id) ?? userImageUrls(message.parts)
        const images = stored.length ? stored : localImages[message.id]
        const files = filesByMessage.get(message.id) ?? localFiles[message.id]
        return [
          {
            ...common,
            role: "user",
            attachments: [],
            metadata: { custom: { ...(images?.length ? { images } : {}), ...(files?.length ? { files } : {}) } },
          },
        ]
      }
      if (message.role === "assistant")
        return [
          {
            ...common,
            content: persistedAssistantParts(
              message.id,
              message.text,
              richPartsByMessage.get(message.id),
              lastQuestion,
              message.parts,
              hideAmounts,
            ),
            role: "assistant",
            status:
              message.status === "streaming" || message.status === "pending"
                ? { type: "running" }
                : message.status === "failed"
                  ? { type: "incomplete", reason: "error" }
                  : { type: "complete", reason: "stop" },
            // The words can land a moment before the cards saved with them.
            metadata: {
              ...assistantMetadata(),
              custom: {
                renderKey: message.key,
                saving: !richPartsByMessage.has(message.id) && Date.now() - message._creationTime < 60_000,
                // The thumb the person pressed, as the server keeps it (null: none); absent until this chat's saved parts are read.
                ...(feedbackRead ? { feedback: feedbackByMessage.get(message.id) ?? null } : {}),
              },
            },
          },
        ]
      return []
    })
  }, [feedbackByMessage, feedbackRead, filesByMessage, hideAmounts, imagesByMessage, localFiles, localImages, messageResults, richPartsByMessage, shownCurrency])

  // Chats are always kept: leaving a chat, starting a new one or leaving Ask AI never deletes it, whatever the Memory switch says.

  const handleNewThread = useCallback(() => {
    viewRef.current += 1
    if (activeThreadIdRef.current) pushAddressRef.current = true
    setPendingTurn(null)
    setDraftProject(null)
    pendingActiveThreadRef.current = null
    activeThreadIdRef.current = null
    setActiveThreadId(null)
    setDraftThread(true)
  }, [setDraftProject])

  /** A yes waiting for its card to show: its bubble is on screen at once, and goes if the card takes it. */
  const [heldAnswer, setHeldAnswer] = useState<{ id: string; text: string; at: number } | null>(null)
  /** The questions sent from this page: only their answers run a card the server confirmed. */
  const sentHereRef = useRef(new Set<string>())
  // A yes to Ask AI's offer switches the app's language and currency as the globe panel does; a name given is saved to
  // the profile the greetings read (Sandbox: its own). Once each, for questions sent from this page.
  const personalOpenedAtRef = useRef(Date.now() - 10 * 60_000)
  const personalAppliedRef = useRef(new Set<string>())
  const setAppLanguage = displayPreferences?.setLanguage
  const setAppCurrency = displayPreferences?.setCurrency
  const saveSandboxName = sandboxName.save
  useEffect(() => {
    const changes = personalChanges(messageResults, (id) => richPartsByMessage.get(id), sentHereRef.current, personalOpenedAtRef.current, personalAppliedRef.current)
    for (const change of changes) {
      personalAppliedRef.current.add(change.key)
      if (change.language) setAppLanguage?.(change.language)
      if (change.currency) setAppCurrency?.(change.currency)
      if (change.name) void (sandbox ? saveSandboxName(change.name) : savePreferences({ preferences: { name: change.name } })).catch(() => undefined)
    }
  }, [messageResults, richPartsByMessage, sandbox, saveSandboxName, savePreferences, setAppCurrency, setAppLanguage])

  const sendPrompt = useCallback(
    async (prompt: string, images: readonly AskAISentImage[] = []) => {
      if (!prompt && images.length === 0) return
      // A yes or no for the waiting card runs it, or drops it; one no card takes goes on as a message.
      if (images.length === 0 && answerPendingProposal(prompt)) {
        const held = proposalAnswerWaits() ? { id: crypto.randomUUID(), text: prompt, at: Date.now() } : null
        if (held) setHeldAnswer(held)
        const taken = await proposalAnswerTaken()
        if (held) setHeldAnswer((current) => (current?.id === held.id ? null : current))
        if (taken) return
      }
      const clientRequestId = crypto.randomUUID()
      const startedAt = Date.now()
      // The markets, tokens and positions picked with "@" go with this message as exact references.
      const mentions = takeAskAIMentions()
      // Over the server's limit: the composer keeps such a message; any other way in is told here, not by the server.
      if (isOverAskAILimit(prompt)) {
        setPendingTurn({ id: clientRequestId, clientRequestId, prompt, startedAt, error: { message: tooLongMessage() } })
        return
      }
      const imageUrls = images.filter((image) => !image.name).map((image) => image.previewUrl)
      const fileChips = images.flatMap((image) => (image.name ? [{ url: image.previewUrl, name: image.name }] : []))
      if (imageUrls.length) setLocalImages((current) => ({ ...current, [clientRequestId]: imageUrls }))
      if (fileChips.length) setLocalFiles((current) => ({ ...current, [clientRequestId]: fileChips }))
      setPendingTurn({
        id: clientRequestId,
        clientRequestId,
        prompt,
        startedAt,
        ...(imageUrls.length ? { images: imageUrls } : {}),
        ...(fileChips.length ? { files: fileChips } : {}),
        ...(images.length ? { sent: images } : {}),
      })
      void preloadAskAIAnswerParts()
      let opened: (threadId: string | null) => void = () => undefined
      try {
        const view = viewRef.current
        const network = askNetworkRef.current
        const projectId = askProjects.draftProjectIdRef.current as Id<"askAIProjects"> | null
        let threadId = activeThreadIdRef.current
        while (!threadId && openingChatRef.current?.view === view) threadId = await openingChatRef.current.threadId
        const showThread = (threadId: string) => {
          if (view !== viewRef.current) return
          setDraftProject(null)
          pendingActiveThreadRef.current = threadId
          activeThreadIdRef.current = threadId
          setActiveThreadId(threadId)
          setDraftThread(false)
        }
        if (!threadId) {
          const opening = { view, threadId: new Promise<string | null>((resolve) => (opened = resolve)) }
          openingChatRef.current = opening
          void opening.threadId.then(() => {
            if (openingChatRef.current === opening) openingChatRef.current = null
          })
        }
        if (!threadId && backendRef.current !== "current") {
          threadId = (await createThreadOn(createThread, network, projectId)).threadId
          showThread(threadId)
          opened(threadId)
        }
        const { askAiModel, askAiAaveData, askAiMemory } = getAppSettings()
        const imageStorageIds = images.map((image) => image.storageId as Id<"_storage">)
        const imageNames = fileChips.length ? images.map((image) => image.name ?? "") : []
        const base = {
          ...(threadId
            ? { threadId, ...(askedFromRef.current ? { network } : {}) }
            : { newThread: { network, ...(projectId ? { projectId } : {}) } }),
          prompt,
          clientRequestId,
          model: askAiModel,
          aaveData: askAiAaveData,
          ...(imageStorageIds.length ? { imageStorageIds } : {}),
          ...(imageNames.length ? { imageNames } : {}),
        }
        // Memory on: earlier chats are context for this answer.
        const turn = askAiMemory ? { ...base, memory: true } : base
        // Every question waits for the positions (in any language): one sent while they load says so, never a part.
        const positions = await snapshotWhenRead(() => sandboxSnapshotRef.current, {
          expected: walletConnectedRef.current,
        })
        const ownDeposits = (positions?.lend ?? []).map((row) => ({ symbol: row.symbol, valueUsd: row.valueUsd }))
        const sandboxTab = Boolean(sandbox && positions && positions.source !== "wallet")
        const noRows: SandboxMarketRow[] = []
        const [markets, earnMarkets] = sandboxTab
          ? await Promise.all([sandboxMarketRows(prompt, ownDeposits).catch(() => noRows), sandboxEarnMarkets(ownDeposits).catch(() => noRows)])
          : [noRows, noRows]
        const checkins =
          sandbox && positions && positions.source !== "wallet"
            ? (await sandboxCheckinRows().catch(() => [])).map(({ id, description, paused }) => ({ id, description, paused }))
            : []
        const shaped = (rows: SandboxMarketRow[]) =>
          !rowLinksRef.current ? rows.map(withoutRowLinks) : assetFiguresRef.current ? rows : rows.map(withoutAssetBorrowed)
        const withMarkets = positions && markets.length ? { ...positions, markets: shaped(markets) } : positions
        const withCheckins = withMarkets && checkins.length ? { ...withMarkets, checkins } : withMarkets
        const standingSnapshot = withCheckins && earnMarkets.length && !positionsStillLoading(withCheckins) ? { ...withCheckins, earnMarkets } : withCheckins
        const sandboxSnapshot = withCheckins && !positionsStillLoading(withCheckins) ? snapshotBeforeStanding(withCheckins) : withCheckins
        // From the fullest request to the plainest: a backend from before a field (Memory, the wallet snapshot's newer rows, Sandbox Activity) rejects it, and a deployment hides the validator's message behind "Server Error", so each is asked again without the newest field.
        const attempts: EnqueueTurnArgs[] = []
        if (sandboxSnapshot && positionsStillLoading(sandboxSnapshot)) {
          attempts.push({ ...turn, sandboxSnapshot })
          if (askAiMemory) attempts.push({ ...base, sandboxSnapshot })
          if (askAiMemory) attempts.push(turn)
        } else if (sandboxSnapshot) {
          if (standingSnapshot) attempts.push({ ...turn, sandboxSnapshot: standingSnapshot })
          attempts.push({ ...turn, sandboxSnapshot })
          if (askAiMemory) attempts.push({ ...base, sandboxSnapshot })
          const beforeMarkets = snapshotBeforeMarkets(sandboxSnapshot)
          attempts.push({ ...turn, sandboxSnapshot: beforeMarkets })
          if (askAiMemory) attempts.push({ ...base, sandboxSnapshot: beforeMarkets })
          const beforeLps = snapshotForOlderBackend(sandboxSnapshot)
          attempts.push({ ...base, sandboxSnapshot: beforeLps })
          const { source: _source, umbrella: _umbrella, ...older } = beforeLps
          const olderRows = {
            ...older,
            borrow: older.borrow.map(({ marketId: _marketId, ...row }) => ({
              ...row,
              debts: row.debts.map(({ assetId: _assetId, ...debt }) => debt),
            })),
          }
          // A wallet's real figures are never sent to a backend that would call them simulated Sandbox positions.
          if (sandboxSnapshot.source !== "wallet") {
            attempts.push({ ...base, sandboxSnapshot: olderRows })
            const { activity: _activity, ...withoutActivity } = olderRows
            attempts.push({ ...base, sandboxSnapshot: withoutActivity })
          }
        } else if (askAiMemory) attempts.push(turn)
        attempts.push(base)
        const pageMarkets = sandbox ? [] : shaped(await chainMarketRows(prompt, CHAIN_MARKET_READS).catch(() => []))
        if (pageMarkets.length) attempts.unshift({ ...attempts[0]!, pageMarkets })
        const pageChart = pageChartRef.current
          ? await import("./page-chart").then(({ utilizationPageChart }) => utilizationPageChart(prompt, currentNetworkMode())).catch(() => null)
          : null
        if (pageChart) attempts.unshift({ ...attempts[0]!, pageChart })
        const timeZone = askerTimeZone()
        if (timeZone) attempts.unshift({ ...attempts[0]!, timeZone })
        if (mentions.length) attempts.unshift({ ...attempts[0]!, mentions: [...mentions] })
        if (askerRef.current) attempts.unshift({ ...attempts[0]!, asker: askerRef.current })
        let queued: Awaited<ReturnType<typeof enqueueTurn>> | undefined
        for (const [index, args] of attempts.entries()) {
          try {
            queued = await enqueueTurn(args)
            break
          } catch (error) {
            if (!retriesWithOlderShape(error, backendRef.current) || index === attempts.length - 1) throw error
          }
        }
        if (!queued) throw new Error("Ask AI could not queue this message")
        if (!threadId) {
          showThread(queued.threadId)
          opened(queued.threadId)
        }
        trackEvent("ask_ai_question")
        const promptMessageId = queued.promptMessageId
        if (typeof promptMessageId === "string") sentHereRef.current.add(promptMessageId)
        if (imageUrls.length && typeof promptMessageId === "string")
          setLocalImages((current) => ({ ...current, [promptMessageId]: imageUrls }))
        if (fileChips.length && typeof promptMessageId === "string")
          setLocalFiles((current) => ({ ...current, [promptMessageId]: fileChips }))
        setPendingTurn((current) =>
          current?.clientRequestId === clientRequestId
            ? { ...current, id: String(queued.turnId), promptMessageId: queued.promptMessageId }
            : current,
        )
        if (stoppedSendRef.current === clientRequestId) {
          const { turnId } = queued
          const sentTo = threadId ?? queued.threadId
          await cancelQueuedTurn({ turnId }).catch(() => cancelRunningTurn({ threadId: sentTo }))
          setPendingTurn((current) => (current?.clientRequestId === clientRequestId ? null : current))
        }
      } catch (error) {
        setPendingTurn((current) =>
          current?.clientRequestId === clientRequestId ? { ...current, error: toFriendlyAskAIError(error) } : current,
        )
      } finally {
        opened(null)
      }
    },
    [cancelQueuedTurn, cancelRunningTurn, createThread, enqueueTurn, sandbox],
  )

  useEffect(() => {
    const current =
      turnQueue?.find((turn) => turn.status === "running") ??
      turnQueue?.find((turn) => turn.status === "queued") ??
      turnQueue?.find((turn) => turn.status === "failed")
    if (current) {
      setPendingTurn((pending) => {
        const id = String(current.id)
        const clientRequestId = current.clientRequestId ?? pending?.clientRequestId ?? id
        const failed = current.status === "failed"
        if (
          pending?.id === id &&
          pending.clientRequestId === clientRequestId &&
          pending.promptMessageId === current.promptMessageId &&
          pending.prompt === current.prompt &&
          Boolean(pending.error) === failed
        )
          return pending
        return {
          id,
          clientRequestId,
          promptMessageId: current.promptMessageId,
          prompt: current.prompt,
          startedAt: pending?.id === id ? pending.startedAt : Date.now(),
          ...(pending?.images?.length && pending.clientRequestId === clientRequestId ? { images: pending.images } : {}),
          ...(pending?.files?.length && pending.clientRequestId === clientRequestId ? { files: pending.files } : {}),
          ...(failed
            ? {
                error: toFriendlyAskAIError(
                  "failureCode" in current && current.failureCode
                    ? { data: { code: current.failureCode } }
                    : new Error("Ask AI could not complete this response"),
                ),
              }
            : {}),
        }
      })
      return
    }
    setPendingTurn((pending) => {
      if (!pending?.promptMessageId) return pending
      const promptIndex = persistedMessages.findIndex((message) => message.id === pending.promptMessageId)
      if (promptIndex < 0) return pending
      const hasTerminalAssistant = persistedMessages
        .slice(promptIndex + 1)
        .some(
          (message) =>
            message.role === "assistant" &&
            "status" in message &&
            (message.status?.type === "complete" || message.status?.type === "incomplete"),
        )
      return hasTerminalAssistant ? null : pending
    })
  }, [persistedMessages, turnQueue])

  const handleNewMessage = useCallback(
    async (message: AppendMessage) => {
      const prompt = message.content
        .filter((part) => part.type === "text")
        .map((part) => part.text)
        .join("\n")
        .trim()
      await sendPrompt(prompt)
    },
    [sendPrompt],
  )

  const queueAdapter = useMemo<ExternalThreadQueueAdapter>(
    () => ({
      items: (turnQueue ?? [])
        .filter((turn) => turn.status === "queued" && String(turn.id) !== pendingTurn?.id)
        .map((turn) => ({
          id: String(turn.id),
          prompt: turn.prompt,
          parts: [{ type: "text" as const, text: turn.prompt }],
        })),
      steerItems: [],
      enqueue: (message) => void handleNewMessage(message),
      steer: (message) => void handleNewMessage(message),
      move: () => undefined,
      edit: (turnId, message) => {
        void cancelQueuedTurn({ turnId: turnId as Id<"askAITurns"> }).then(() => handleNewMessage(message))
      },
      remove: (turnId) => void cancelQueuedTurn({ turnId: turnId as Id<"askAITurns"> }),
    }),
    [cancelQueuedTurn, handleNewMessage, turnQueue, pendingTurn?.id],
  )

  // The chat's last answer stopped with Stop (turnQueue's cancelled turn, never a question taken out of the queue): its
  // reply reads "You stopped" and Resume goes on with it.
  const stopped = useMemo(() => stoppedAnswerIn(persistedMessages, turnQueue), [persistedMessages, turnQueue])
  const stoppedTurn = stopped?.turn ?? null
  // Resume is going on from a stopped answer: its words so far read as the answer being written until the rest arrives.
  const resumingPrompt = turnQueue?.find((turn) => "resuming" in turn && turn.resuming)?.promptMessageId
  // A question taken out of the queue was never asked: the chat leaves it out, so the answer above it stays the last one.
  // Every answer stopped with Stop reads "You stopped", the earlier ones too, not only the one the queue names.
  const shownMessages = useMemo(() => {
    const asked = withoutRemovedQuestions(persistedMessages, turnQueue)
    return markResumingAnswer(markStoppedAnswer([...asked], stoppedQuestionsIn(asked, turnQueue)), resumingPrompt)
  }, [persistedMessages, turnQueue, resumingPrompt])
  const stoppedPrompt = stopped?.prompt
  const retryStopped = useCallback(async () => {
    // A stopped answer the queue no longer names is asked again.
    if (!stoppedTurn) return stoppedPrompt ? sendPrompt(stoppedPrompt) : undefined
    try {
      await retryFailedTurn({ turnId: stoppedTurn.id })
    } catch {
      await sendPrompt(stoppedTurn.prompt)
    }
  }, [retryFailedTurn, sendPrompt, stoppedPrompt, stoppedTurn])
  // Resume goes on with the same answer from its last word; a backend without it yet (send shape under 6) asks the
  // question again, as Retry did, and so does a Resume the server refuses.
  const resumeTaken = (liveQuota?.sendShape ?? 0) >= 6
  // A second press while the first is on its way does nothing: it would fail and ask the question again.
  const resuming = useRef(false)
  const resumeStopped = useCallback(async () => {
    if ((!stoppedTurn && !stoppedPrompt) || resuming.current) return
    resuming.current = true
    try {
      if (!resumeTaken || !stoppedTurn) return await retryStopped()
      try {
        await resumeStoppedTurn({ turnId: stoppedTurn.id })
      } catch {
        await retryStopped()
      }
    } finally {
      resuming.current = false
    }
  }, [resumeStoppedTurn, resumeTaken, retryStopped, stoppedPrompt, stoppedTurn])

  /** Retry under a failed message: its turn runs again, or, when it never reached the server, the message is sent again. */
  const retryPending = useCallback(async () => {
    if (!pendingTurn?.error) return
    if (!pendingTurn.promptMessageId) return sendPrompt(pendingTurn.prompt, pendingTurn.sent)
    await retryFailedTurn({ turnId: pendingTurn.id as Id<"askAITurns"> })
    setPendingTurn(null)
  }, [pendingTurn, retryFailedTurn, sendPrompt])

  const stopAnswer = useCallback(async () => {
    if (pendingTurn && !pendingTurn.promptMessageId && !pendingTurn.error) {
      stoppedSendRef.current = pendingTurn.clientRequestId
      return
    }
    if (!resolvedActiveThreadId) return
    const stopped = await cancelRunningTurn({ threadId: resolvedActiveThreadId })
    if (stopped === false && pendingTurn)
      await cancelQueuedTurn({ turnId: pendingTurn.id as Id<"askAITurns"> }).catch(() => cancelRunningTurn({ threadId: resolvedActiveThreadId }))
    setPendingTurn(null)
  }, [cancelQueuedTurn, cancelRunningTurn, pendingTurn, resolvedActiveThreadId])

  const inLine = Boolean(turnQueue?.some((turn) => String(turn.id) === pendingTurn?.id && "waiting" in turn && turn.waiting))
  // A multi-step ask's plan, from the server as soon as the turn starts, until the answer is saved with its own.
  const runningPlan = useMemo(() => {
    const turn = turnQueue?.find((entry) => entry.status === "running" && String(entry.id) === pendingTurn?.id)
    return turn && "plan" in turn ? turn.plan : undefined
  }, [pendingTurn?.id, turnQueue])
  const turnMessages = useMemo<readonly ThreadMessage[]>(() => {
    const persistedMessages = shownMessages
    if (!pendingTurn) return persistedMessages
    const persistedPrompt = persistedMessages.some(
      (message) => message.role === "user" && message.id === pendingTurn.promptMessageId,
    )
    const transient: ThreadMessage[] = []
    if (!persistedPrompt)
      transient.push({
        id: `${pendingTurn.id}-user`,
        role: "user",
        content: [{ type: "text", text: pendingTurn.prompt }],
        attachments: [],
        createdAt: new Date(pendingTurn.startedAt),
        metadata: {
          custom: {
            ...(pendingTurn.images?.length ? { images: pendingTurn.images } : {}),
            ...(pendingTurn.files?.length ? { files: pendingTurn.files } : {}),
          },
        },
      })
    const promptIndex = pendingTurn.promptMessageId
      ? persistedMessages.findIndex((message) => message.id === pendingTurn.promptMessageId)
      : -1
    const hasPersistedAssistant =
      promptIndex >= 0 && persistedMessages.slice(promptIndex + 1).some((message) => message.role === "assistant")
    if (pendingTurn.error && !hasPersistedAssistant)
      transient.push({
        id: `${pendingTurn.id}-assistant`,
        role: "assistant",
        content: [],
        status: { type: "incomplete", reason: "error", error: pendingTurn.error },
        createdAt: new Date(pendingTurn.startedAt + 1),
        metadata: assistantMetadata(),
      })
    else if (!hasPersistedAssistant)
      transient.push({
        id: `${pendingTurn.id}-assistant`,
        role: "assistant",
        content: [],
        status: { type: "running" },
        createdAt: new Date(pendingTurn.startedAt + 1),
        metadata: { ...assistantMetadata(), custom: inLine ? { waiting: true } : {} },
      })
    const withPlan = withRunningPlan([...persistedMessages, ...transient], pendingTurn.promptMessageId, runningPlan)
    // The turn's plan row says when the model is searching the web; without it the answer shows as it always has.
    return withWebSearchStatus(withPlan, pendingTurn.promptMessageId, runningPlan)
  }, [inLine, pendingTurn, runningPlan, shownMessages])
  const messages = useMemo<readonly ThreadMessage[]>(
    () =>
      heldAnswer
        ? [
            ...turnMessages,
            {
              id: `${heldAnswer.id}-held`,
              role: "user",
              content: [{ type: "text", text: heldAnswer.text }],
              attachments: [],
              createdAt: new Date(heldAnswer.at),
              metadata: { custom: {} },
            },
          ]
        : turnMessages,
    [heldAnswer, turnMessages],
  )

  // The waiting card, from the messages themselves: a yes said while its reply is still being written finds it.
  const ranOnYesRef = useRef(new Set<string>())
  useEffect(() => {
    const pending = pendingCardOf(turnMessages, Date.now(), askNetwork)
    setKnownPendingCard(pending?.key ?? null, pending?.action ?? null)
    // A yes that reached the server came back with its card marked confirmed: it runs once, when it shows, and only on the page that sent that yes.
    if (pending?.confirmed && askedHere(turnMessages, pending.messageId, sentHereRef.current) && !ranOnYesRef.current.has(pending.key)) {
      ranOnYesRef.current.add(pending.key)
      runWhenShown(pending.key)
    }
  }, [askNetwork, turnMessages])
  useEffect(() => () => setKnownPendingCard(null), [])

  const runtime = useExternalStoreRuntime({
    messages,
    isRunning: Boolean(pendingTurn && !pendingTurn.error),
    onNew: handleNewMessage,
    onReload: retryPending,
    onCancel: stopAnswer,
    queue: queueAdapter,
    suggestions: askAISuggestionsFor(guest).map((suggestion) => ({ prompt: suggestion.prompt })),
  })

  const copyText = (text: string, said: string) => {
    const copied = navigator.clipboard?.writeText(text) ?? Promise.reject(new Error("No clipboard"))
    copied.then(
      () => setChatNotice({ text: said }),
      () => setChatNotice({ text: t("The link could not be copied"), tone: "error" }),
    )
  }
  const orSayFailed = (action: Promise<unknown>) =>
    void action.catch(() => setChatNotice({ text: t("That did not work. Try again."), tone: "error" }))
  // The open chat is left before it is deleted, so the page never stands on a chat it can no longer read.
  const leaveChat = (threadId: string) => {
    if (activeThreadIdRef.current === threadId) handleNewThread()
  }
  const keepOpen = (threadId: string) => {
    if (activeThreadIdRef.current === threadId) setUrlChat(threadId)
  }
  const options = chatOptions.options
  const moveThread = (threadId: string, projectId: string | null) =>
    chatOptions.keepPinnedWhile(threadId, projectId, askProjects.listProps.onMoveThread(threadId, projectId))
  const chatActions: AskAIChatActions = {
    pinnedIds: new Set(options?.pinned.map((thread) => thread.threadId)),
    onCopyLink: (threadId) => {
      const share = options?.shares.find((entry) => entry.threadId === threadId)
      if (share) return copyText(askAIShareUrl(share.token), t("Share link copied. Anyone with it can read this chat."))
      copyText(`${window.location.origin}/ask?${ASK_AI_CHAT_PARAM}=${encodeURIComponent(threadId)}`, t("Link copied. Only you can open it."))
    },
    onDelete: (chat) => setChatDialog({ kind: "delete", chat }),
    ...(options
      ? {
          onPin: (threadId: string, pinned: boolean) => {
            keepOpen(threadId)
            orSayFailed(chatOptions.setPinned(threadId, pinned, openableThreads.find((thread) => thread.threadId === threadId)))
          },
          onShare: (chat: AskAIChatRef) => setChatDialog({ kind: "share", chat }),
        }
      : {}),
  }

  if (!contentReady) return <AskAILoadingBody />

  return (
    <AssistantRuntimeProvider runtime={runtime}>
     <AskAIProposalPanelContext.Provider value={setPanelProposal}>
     <AskAIProposalPanelCloseContext.Provider value={closePanelProposal}>
      <AskAIMessagePartsSubscriber threadId={resolvedActiveThreadId} onData={onMessageParts} />
      <AskAIMessageImagesSubscriber threadId={resolvedActiveThreadId} onData={setMessageImages} />
      {/* The positions each question carries: the Sandbox tab's own, and on a chain the same live wallet read the
          side panel and Portfolio show, so an answer never disagrees with the panel beside it. */}
      {hasSession && (sandbox || siwe?.wallet) ? (
        <SandboxPortfolioSnapshotSource snapshotRef={sandboxSnapshotRef} source={sandbox ? "sandbox" : "wallet"} />
      ) : null}
      {askProjects.source}
      {chatOptions.source}
      <AskAIChatDialogs
        dialog={chatDialog}
        onClose={() => setChatDialog(null)}
        actions={{
          shareOf: (threadId) => chatOptions.options?.shares.find((share) => share.threadId === threadId),
          onShare: chatOptions.share,
          onStopSharing: chatOptions.stopSharing,
          onCopy: copyText,
          onDelete: async (threadId) => {
            leaveChat(threadId)
            await chatOptions.deleteThread(threadId)
            setChatNotice({ text: t("Chat deleted") })
          },
          onNewProject: async (threadId, name) => {
            const projectId = await askProjects.listProps.onCreateProject(name)
            await moveThread(threadId, projectId)
          },
        }}
      />
      {/* Signed in while this browser's guest still has chats: they move only when the person says Keep. */}
      {siwe?.wallet ? <AskAIKeepChatsCard key={siwe.wallet} wallet={siwe.wallet} /> : null}
      <AskAIChatToast notice={chatNotice} onDone={clearChatNotice} />
      <main className={ASK_AI_MAIN_CLASS}>
        <AskAIThreadList
          {...askProjects.listProps}
          onMoveThread={moveThread}
          chatActions={chatActions}
          pinnedThreads={pinnedThreads}
          onNewThreadInProject={(projectId) => {
            handleNewThread()
            setDraftProject(projectId)
          }}
          open={threadsOpen}
          activeThreadId={resolvedActiveThreadId}
          threads={keptThreads ?? threads}
          onClose={() => setThreadsOpen(false)}
          onOpen={() => setThreadsOpen(true)}
          onNewThread={handleNewThread}
          onSelectThread={(threadId) => {
            viewRef.current += 1
            if (threadId !== activeThreadIdRef.current) pushAddressRef.current = true
            setPendingTurn(null)
            setDraftThread(false)
            // A search result may be older than the loaded pages: they are read until it appears.
            setUrlChat(threadId)
            activeThreadIdRef.current = threadId
            setActiveThreadId(threadId)
          }}
          onRenameThread={async (threadId, title) => {
            await renameThread({ threadId, title })
          }}
          archivedThreads={archivedThreads}
          onArchiveThread={async (threadId) => {
            await archiveThread({ threadId })
            if (threadId === resolvedActiveThreadId) {
              setPendingTurn(null)
              const fallbackThreadId = threads.find((thread) => thread.threadId !== threadId)?.threadId ?? null
              activeThreadIdRef.current = fallbackThreadId
              setActiveThreadId(fallbackThreadId)
            }
          }}
          onUnarchiveThread={async (threadId) => {
            await unarchiveThread({ threadId })
            setDraftThread(false)
            activeThreadIdRef.current = threadId
            setActiveThreadId(threadId)
          }}
          quota={quota}
          loadingThreads={threadPageStatus === "LoadingFirstPage" && !keptThreads}
          canLoadMore={threadPageStatus === "CanLoadMore" && threads.length > 0}
          onLoadMore={() => loadMoreThreads(30)}
          canLoadMoreArchived={archivedPageStatus === "CanLoadMore" && archivedThreads.length > 0}
          onLoadMoreArchived={() => loadMoreArchivedThreads(20)}
        />
        <AskAIThread
          threadsOpen={threadsOpen}
          onToggleThreads={() => setThreadsOpen((open) => !open)}
          panelOpen={panelOpen}
          onTogglePanel={() => setPanelOpen((open) => !open)}
          onNewThread={() => void handleNewThread()}
          onRenameThread={async (threadId, title) => {
            await renameThread({ threadId, title })
          }}
          onArchiveThread={async (threadId) => {
            await archiveThread({ threadId })
            setPendingTurn(null)
            const fallbackThreadId = threads.find((thread) => thread.threadId !== threadId)?.threadId ?? null
            activeThreadIdRef.current = fallbackThreadId
            setActiveThreadId(fallbackThreadId)
          }}
          chatActions={chatActions}
          projectId={activeThread?.projectId ? String(activeThread.projectId) : undefined}
          projects={askProjects.listProps.projects}
          onMoveThread={moveThread}
          onNewProject={(chat) => setChatDialog({ kind: "project", chat })}
          threadId={resolvedActiveThreadId}
          title={activeThreadTitle && activeThreadTitle !== "New Chat" ? activeThreadTitle : null}
          displayName={sandbox ? (sandboxName.name ?? displayName) : displayName}
          guest={guest}
          returning={returning || threads.length > 0 || archivedThreads.length > 0}
          messagesRemaining={quota ? Math.max(0, quota.limit - quota.used) : null}
          quotaResetsAt={quota?.resetsAt ?? null}
          loading={
            (Boolean(activeThreadId) && threadPageStatus === "LoadingFirstPage") ||
            (Boolean(resolvedActiveThreadId) && messagePageStatus === "LoadingFirstPage")
          }
          usage={chatContextUsage(
            messageResults.map((message) => (message.role === "assistant" ? richPartsByMessage.get(message.id)?.usage : undefined)),
          )}
          model={
            richPartsByMessage.get(
              messageResults.findLast(
                (message) => message.role === "assistant" && Boolean(richPartsByMessage.get(message.id)?.model),
              )?.id ?? "",
            )?.model ?? null
          }
          canLoadMoreMessages={messagePageStatus === "CanLoadMore"}
          onLoadMoreMessages={() => loadMoreMessages(50)}
          queue={(turnQueue ?? []).filter((turn) => turn.status === "queued" && String(turn.id) !== pendingTurn?.id)}
          runningPrompt={pendingTurn?.error ? undefined : pendingTurn?.prompt}
          messages={messages}
          onRetry={retryPending}
          onResumeStopped={stopped ? resumeStopped : undefined}
          onSend={sendPrompt}
          onCancelRunning={stopAnswer}
          onCancelQueued={async (turnId) => {
            await cancelQueuedTurn({ turnId: turnId as Id<"askAITurns"> })
          }}
        />
        <AskAISidePanel
          className={panelOpen || panelProposal ? "max-lg:hidden" : "hidden"}
          quota={quota}
          proposal={panelProposal}
          onCloseProposal={() => setPanelProposal(null)}
        />
      </main>
     </AskAIProposalPanelCloseContext.Provider>
     </AskAIProposalPanelContext.Provider>
    </AssistantRuntimeProvider>
  )
}
