"use client"

import { aprToApyPct } from "@/app/lib/rates/aave-reference"
import { toolStepsFromParts } from "./components/ask-ai-tool-activity"
import {
  AskAIProposalPanelCloseContext,
  AskAIProposalPanelContext,
  asProposal,
  type AskAIProposal,
  type AskAIProposalOutcome,
} from "./components/ask-ai-action-proposal"
import { AskAISidePanel } from "./components/ask-ai-side-panel"
import { writeChatAddress } from "./chat-history"
import { answerPendingProposal } from "./components/ask-ai-voice"
import { useClaimGuestThreads } from "@/app/ask/claim-guest-threads"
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
  ASK_AI_SUGGESTIONS,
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
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { currentAskAIQuota } from "./components/ask-ai-quota-card"
import { ASK_AI_HAS_CHATS_KEY, AskAILoadingBody, resetAskAILoadingClock } from "./components/ask-ai-skeleton"
import { ASK_AI_MAIN_CLASS } from "./components/ask-ai-frame"
import { buildAaveCard } from "./components/ask-ai-aave-card"
import { formatActionUsd } from "@/app/lib/action-system/formatters"
import { fixedDigits, formatMultiple, formatPercent, formatTokenAmount } from "@/app/lib/format"
import { ASK_AI_AMOUNT_MASK, type AskAIFinancialResult } from "./components/ask-ai-financial-result-card"
import { useOptionalDisplayPreferences } from "@/app/components/display-preferences"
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
import { chainMarketRows, sandboxEarnMarkets, sandboxMarketRows, type SandboxMarketRow } from "./sandbox-market-rows"
import { applySandboxCheckinChanges, sandboxCheckinRows } from "./ask-ai-sandbox-checkins"
import { borrowApyPct, formatLtvPct, riskPremiumRangeLabel } from "@/app/lib/borrow-market-rows"

// The send mutation's args, the question's images (`imageStorageIds`, any number) included.
type EnqueueTurnArgs = FunctionArgs<typeof api.askAI.enqueueTurn>

/**
 * The reads the Borrow, Earn and Loop pages show, from the same CDN copies (public-reads.ts): about 210 KB a question
 * from Convex before. Convex answers only when no copy does.
 */
const backendClient = async () => (await import("./ask-ai-convex-boundary")).askAIBackendClient()
const CHAIN_MARKET_READS = {
  list: async () => (await readPublicOnce("markets:listMarketSnapshots")) ?? (await (await backendClient())?.query(api.markets.listMarketSnapshots, {})) ?? [],
  loops: async () => (await readPublicOnce("loop:markets")) ?? (await (await backendClient())?.query(api.loop.markets, {})) ?? [],
  // Umbrella's stake markets, read from the chain as Hot markets reads them; the backend has none.
  umbrella: async () => {
    const mode = currentNetworkMode()
    const chainId = mode ? networkModeFor(mode).chainId : null
    if (!chainId) return []
    return (await import("@/app/components/hot-markets/umbrella-chain-markets")).readUmbrellaChainMarkets(chainId)
  },
}

/** What a backend from before a field says when it is sent one; production hides its validator behind "Server Error". */
const OLDER_BACKEND = /sandboxSnapshot|activity|memory|source|umbrella|walletLps|walletLpTotals|markets|notReadYet|timeZone|marketId|assetId|ArgumentValidationError|Server Error/

/**
 * Whether a refused send is asked again with an older, plainer shape. The backend's own answer about the message
 * (a ConvexError: too long, rate limited, an archived chat, the day's messages used) is the same for every shape, so it
 * is never asked again (G1: an over-long message failed six times). A snapshot over its bounds is the one such
 * answer an older, smaller shape can still pass. A current backend (`quota.sendShape`) knows every field, so its plain
 * error is about something else and up to nine more sends would only add to its load; before the quota says which it is,
 * only an error that names a field is.
 */
export function retriesWithOlderShape(error: unknown, backend: "older" | "current" | "unknown" = "older"): boolean {
  const data = (error as { data?: unknown } | null | undefined)?.data
  if (data !== undefined && data !== null) {
    const message = typeof data === "object" ? (data as { message?: unknown }).message : data
    return typeof message === "string" && message.startsWith("Sandbox snapshot is invalid")
  }
  if (backend === "current") return false
  return OLDER_BACKEND.test(backend === "unknown" ? String(error).replace(/Server Error/g, "") : String(error))
}

/** Whether this device has had chats (set by the page once its list loads); blocked storage reads as none. */
function hasStoredChats(): boolean {
  try {
    return Boolean(window.localStorage.getItem(ASK_AI_HAS_CHATS_KEY))
  } catch {
    return false
  }
}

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
  /** The images sent with the question, as local URLs, for its bubble until the saved message shows them. */
  images?: string[]
  /** Its other files (a PDF, a document…), as chips with local URLs, likewise. */
  files?: AskAIFileChip[]
  /** What was attached, to send again if the message never reached the server. */
  sent?: readonly AskAISentImage[]
}

/** Whether a row of askAI.messageImages is an image (rows from before other files came carry an image type). */
function isImageRow(image: Record<string, unknown>): boolean {
  return typeof image.contentType !== "string" || image.contentType.startsWith("image/")
}

/**
 * Each question's image URLs from askAI.messageImages, by its saved message id. A pruned file (url null) is left out;
 * a row of another shape is ignored, and so is a file that is not an image (messageFileChips).
 */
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

/** Each question's other files (a PDF, a document, text…) from askAI.messageImages, as chips with their names. */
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

/**
 * A saved user message's images as `file` parts with an image type. askAI.enqueueTurn saves the question as text
 * only, so today they come from askAI.messageImages (`messageImageUrls`); this reads them should a message carry any.
 */
export function userImageUrls(parts: unknown): string[] {
  if (!Array.isArray(parts)) return []
  return parts.flatMap((part) => {
    const p = asObject(part)
    const url = typeof p.url === "string" ? p.url : ""
    const type = typeof p.mediaType === "string" ? p.mediaType : ""
    return p.type === "file" && type.startsWith("image") && /^(https:|http:|blob:|data:image\/)/.test(url) ? [url] : []
  })
}

// Lane B persists these; Lane C only reads them and never fabricates fields
// that are absent.
/** From this width both side panels start open; narrower, they wait for their toggles. */
const ASK_AI_PANELS_OPEN_QUERY = "(min-width: 1440px)"

type PersistedRichParts = {
  tool?: { name: string; query: string; request: string; result: string }
  retrievalChunks?: Array<{ title: string; locator: string; text: string; score?: number }>
  sources?: unknown[]
  visual?: { kind?: "aave_apy"; label: string; value: string; points: number[]; delta?: string }
  financialResults?: Array<{ kind?: string; dataProvenance?: string; payload: unknown }>
  modeRun?: AskAiRun
  /** Typed widgets under the answer; today CoinGecko price charts (askAI.completeGeneratedTurn `widgets`). */
  widgets?: unknown[]
  /** Figures in the answer that the data it read does not account for. */
  unverifiedFigures?: string[]
  usage?: AskAIUsage
  /** The model that wrote the answer (askAI.completeGeneratedTurn). */
  model?: string
  /** What became of each action card, by its index among the answer's cards (askAI.recordProposalOutcome). */
  proposalOutcomes?: Record<string, AskAIProposalOutcome>
}

type AskAIMetric = AskAIFinancialResult["metrics"][number]

const asObject = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" ? (value as Record<string, unknown>) : {}

const formatUsd = (value: unknown): string | null =>
  typeof value === "number" && Number.isFinite(value) ? formatActionUsd(value, { exact: true }) : null

/** Text that holds a money figure: a currency sign before or after the number. */
const CURRENCY_TEXT = /[$€£¥₹₩₽₺₦₱]|\b(USD|EUR|GBP|CHF|JPY)\b/

/** A wallet amount under Settings → Hide balances: the dots Portfolio shows. A missing figure stays missing. */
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

/** False until /ask first opens after a page load; true after, while the app stays loaded. */
let askOpenedSinceLoad = false

/**
 * The chat this tab had open on a network, kept apart per network so a return to Ask AI on Sepolia never opens a
 * Sandbox chat. A page load or reload that lands on /ask forgets them all, once, on both networks alike: the page
 * mounting again during the same load (the loading frame, React's dev double run) found the chat still saved and
 * reopened it in Sandbox only (reloading /ask reopened the last chat, a finding fixed before).
 */
export function askActiveThreadKey(network: "sandbox" | "sepolia"): string {
  return `${ACTIVE_THREAD_STORAGE_KEY}.${network}`
}

export function storedActiveThread(network: "sandbox" | "sepolia"): string | null {
  try {
    if (!askOpenedSinceLoad) {
      askOpenedSinceLoad = true
      if (landedOnAsk())
        for (const key of [ACTIVE_THREAD_STORAGE_KEY, askActiveThreadKey("sandbox"), askActiveThreadKey("sepolia")])
          window.sessionStorage.removeItem(key)
    }
    // A tab from before the per-network keys kept one; a chat of the other network is closed once the list loads.
    return window.sessionStorage.getItem(askActiveThreadKey(network)) ?? window.sessionStorage.getItem(ACTIVE_THREAD_STORAGE_KEY)
  } catch {
    return null
  }
}

/** The URL's chat (`/ask?chat=<threadId>`): each chat has its own address, so a reload or a link reopens it. */
export const ASK_AI_CHAT_PARAM = "chat"

export function chatFromUrl(search: string): string | null {
  const id = new URLSearchParams(search).get(ASK_AI_CHAT_PARAM)?.trim()
  return id && id.length <= 64 && /^[\w-]+$/.test(id) ? id : null
}

/** The address with `threadId` as its chat (none: a new chat), every other parameter kept. */
export function withChatInUrl(href: string, threadId: string | null): string {
  const url = new URL(href)
  if (threadId) url.searchParams.set(ASK_AI_CHAT_PARAM, threadId)
  else url.searchParams.delete(ASK_AI_CHAT_PARAM)
  return `${url.pathname}${url.search}${url.hash}`
}

/** For tests: the next mount reads as the first after a page load. */
export function resetAskLandingForTests(): void {
  askOpenedSinceLoad = false
}

/** Whether this page load (a visit or a reload, not Back) opened /ask itself. */
function landedOnAsk(): boolean {
  const entry = window.performance?.getEntriesByType?.("navigation")?.[0] as PerformanceNavigationTiming | undefined
  if (!entry || entry.type === "back_forward") return false
  try {
    return new URL(entry.name).pathname.startsWith("/ask")
  } catch {
    return false
  }
}

/** Token families a question names loosely: "ETH" asks about WETH, "BTC" about WBTC (as sandbox-market-rows.ts reads them). */
const TOKEN_FAMILIES = [
  ["eth", "weth", "steth", "wsteth", "reth", "weeth", "cbeth"],
  ["btc", "wbtc", "cbbtc", "tbtc", "lbtc"],
]
const tokenWords = (text: string) => text.toLowerCase().split(/[^a-z0-9]+/).filter((word) => /[a-z]/.test(word))

/**
 * A market card's rows cut to the markets the question names, else to the ones its answer names, else all of them: a
 * short question about one or two markets got a 36-row "Market results" card. A row is named by a token
 * of its name ("ETH / USDT" by ETH) or of its venue ("Uniswap v3 Stable · GHO / USDC" by GHO).
 */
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
  // Asked for all of them, the card keeps them all.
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

/**
 * Loop's table beside an answer about another rate (a deposit or borrow rate asked in French, Chinese, Spanish or
 * Arabic): the answer states rates and none of them is in the table.
 */
export function isUnrelatedLoopCard(card: { title: string; rows?: Array<{ cells: string[] }> }, answer: string): boolean {
  return card.title === "Loop rates" && ratesIn(answer).length > 0 && !(card.rows ?? []).some((row) => quotesRow(answer, row))
}

/** A table without the figure columns no row has ("—" all the way down); the name and the first figure always stay. */
function withoutEmptyColumns<R extends { cells: string[] }>(columns: string[], rows: R[]): [string[], R[]] {
  // A column no row has a figure for is left out ("No data" down a whole TVL column).
  const kept = columns.map((_, index) => index < 2 || rows.some((row) => row.cells[index] !== "—" && row.cells[index] !== "No data"))
  return [columns.filter((_, index) => kept[index]), rows.map((row) => ({ ...row, cells: row.cells.filter((_, index) => kept[index]) }))]
}

/**
 * Two decimals in the viewer's digits and currency, as the market lists ("$32.00K → $29.90K" read alike, L7): to the cent
 * under $10,000, compact from there. `_oneDecimal` is kept for callers; every compact figure has two decimals now.
 */
const formatCompactUsd = (value: unknown, _oneDecimal = false): string | null => {
  if (typeof value !== "number" || !Number.isFinite(value)) return null
  if (Math.abs(value) < 10_000) return formatActionUsd(value, { exact: true })
  return formatActionUsd(value, { compact: true })
}

/**
 * A before → after pair in one format: "$10.55K → $6,327.34" mixed the two in one cell; when either side is
 * $10,000 or more both are compact ("$10.55K → $6.33K"), else both to the cent.
 */
export function formatUsdPair(before: unknown, after: unknown): [string | null, string | null] {
  const big = [before, after].some((value) => typeof value === "number" && Number.isFinite(value) && Math.abs(value) >= 10_000)
  const one = (value: unknown) =>
    typeof value !== "number" || !Number.isFinite(value) ? null : formatActionUsd(value, big ? { compact: true } : { exact: true })
  return [one(before), one(after)]
}

/** A stress row's pair: it leads the name ("ETH / GHO · Blue-chip Loop"); a backend from before 23 Dec put it last. */
function stressPairOf(where: string): string {
  const parts = where.split("·")
  return parts.find((part) => part.includes("/")) ?? parts[0] ?? ""
}

/** A market label's tokens for its icons: "USDC / WETH" → ["USDC", "WETH"], "GHO" → ["GHO"]. */
export function marketIcons(label: string): string[] {
  return label
    .split("·")[0]!
    // A weighted pool's weights are not tokens: "80/20 AURA/WETH" drew WETH alone.
    .replace(/^\s*\d{1,2}\s*\/\s*\d{1,2}\s+/, "")
    .split(/[/-]/)
    .map((part) => part.trim().split(/\s+/)[0] ?? "")
    .filter((symbol) => /^[A-Za-z][A-Za-z0-9.]{1,11}$/.test(symbol))
    .slice(0, 2)
}

/** The market's own page, by the scope its row carries. */
function marketHref(market: Record<string, unknown>): string | undefined {
  const slug = typeof market.slug === "string" && /^[a-z0-9:_-]+$/i.test(market.slug) ? market.slug : null
  if (!slug) return undefined
  if (market.scope === "lend") return `/earn/assets/${slug}`
  if (market.scope === "pool") return `/borrow/collateral/${slug}`
  if (market.scope === "asset") return `/borrow/assets/${slug}`
  return undefined
}

const metricOf = (label: string, value: string | null, after?: string | null): AskAIMetric | null =>
  value == null ? null : after != null ? { label, value, after } : { label, value }

// A financial tool result renders only when its verbatim payload already matches
// the card's display shape. Anything else is skipped — never fabricated.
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

// Reshape a verbatim financial tool result into the display card, per tool kind.
// Returns null (card hidden) when the figures are absent — never invents them.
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
  // Settings → Hide balances: the wallet's own amounts read as dots, as on Portfolio. Market figures (TVL, prices),
  // health factors and rates stay. Every wallet card below formats its money with it (a before → after pair with formatUsdPair).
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
      // Equity, not gross exposure, so these rows add up to the Net value headline.
      const productRows = [
        ["Earn", usd(t.lendNetValueUsd ?? canonicalFromRows.lend ?? t.lendNetUsd ?? t.lendUsd)],
        ["Borrow", usd(t.borrowNetValueUsd ?? canonicalFromRows.borrow ?? t.borrowNetUsd ?? t.borrowUsd)],
        // A loop's equity is its own row, as on the Portfolio: never inside Borrow.
        ["Loop", usd(t.loopNetValueUsd)],
        ["Umbrella", usd(t.umbrellaNetValueUsd)],
        ["Liquid", usd(t.liquidNetValueUsd ?? canonicalFromRows.liquid ?? t.liquidNetUsd ?? t.liquidUsd)],
      ].flatMap(([product, value], index) => (value ? [{ id: `product-${index}`, cells: [product ?? "", value] }] : []))
      // A payload that names its positions (the wallet's live read) lists them, each with its token icons, as the
      // Portfolio does ("Analyze my positions" answered in plain text only).
      // Each position's own rate, as the Portfolio shows it: APY on deposits, stakes and Loops, APR on debt (the card had no rate at all).
      const ratePct = (value: unknown, unit: "APY") =>
        typeof value === "number" && Number.isFinite(value) ? `${formatPercent(value)} ${unit}` : null
      const rateOf = (row: Record<string, unknown>) => ratePct(row.netApyPct ?? row.apyPct, "APY") ?? ratePct(typeof row.aprPct === "number" ? aprToApyPct(row.aprPct) : row.aprPct, "APY")
      const named = (rows: Record<string, unknown>[] | null, type: (row: Record<string, unknown>) => string, sign = 1) =>
        (rows ?? []).flatMap((row) => {
          const label = typeof row.symbol === "string" ? row.symbol : typeof row.pair === "string" ? row.pair : null
          const value = typeof row.valueUsd === "number" ? row.valueUsd : typeof row.collateralUsd === "number" ? row.collateralUsd - Number(row.debtUsd ?? 0) : null
          // A deposit's or debt's risk premium (`riskPremiumPct`, the green "+X%" Portfolio shows under its base APY).
          const premium = typeof row.riskPremiumPct === "number" && Number.isFinite(row.riskPremiumPct) && row.netApyPct == null ? row.riskPremiumPct : undefined
          return label && value != null && Number.isFinite(value) ? [{ label, type: type(row), value: sign * value, rate: rateOf(row), premium }] : []
        })
      const listed = [
        ...named(rawLend, () => "Earn"),
        ...named((rawBorrow ?? []).filter((row) => row.state !== "debt"), (row) => (typeof row.venue === "string" ? `Collateral · ${row.venue}` : "Collateral")),
        ...named((rawBorrow ?? []).filter((row) => row.state === "debt"), () => "Debt", -1),
        ...named(rowsFor("loops"), (row) => (typeof row.leverage === "number" ? `Loop · ${formatMultiple(row.leverage)}` : "Loop")),
        ...named(rowsFor("umbrella"), () => "Umbrella"),
        ...named(rawLiquid, () => "Wallet"),
      ]
      const withRates = listed.some((row) => row.rate)
      const positions = listed.map((row, index) => ({
        id: `position-${index}`,
        icons: marketIcons(row.label.replace(/^.*·\s*/, "")),
        cells: [row.label, row.type, ...(withRates ? [row.rate ?? "—"] : []), usd(row.value) ?? ""],
        ...(withRates && row.rate && row.premium !== undefined ? { premiums: { 2: row.premium } } : {}),
      }))
      const health = typeof p.lowestHealthFactor === "number" && Number.isFinite(p.lowestHealthFactor) ? fixedDigits(p.lowestHealthFactor, 2) : null
      const metrics = [
        metricOf("Net value", usd(t.netValueUsd)),
        ...(positions.length ? [metricOf("Borrowed", usd(t.totalDebtUsd)), metricOf("Health factor", health)] : []),
      ].filter((metric): metric is AskAIMetric => metric !== null)
      return table(
        "portfolio",
        // Sandbox figures come from the tab's simulated positions (askAITools reads the turn's snapshot).
        p.simulated === true ? "Your Sandbox portfolio" : "Your Avana portfolio",
        positions.length ? ["Position", "Type", ...(withRates ? ["Rate"] : []), "Value"] : ["Product", "Value"],
        positions.length ? positions : productRows,
        metrics,
      )
    }
    case "engine_snapshot": {
      const sum = asObject(p.summary)
      const days = typeof sum.lendProjectionDays === "number" ? sum.lendProjectionDays : null
      // Answer first: a projection question wants the projected figure.
      return compact("position_risk", "Engine projection", [
        metricOf(days ? `Projected yield (${days}d)` : "Projected yield", usd(sum.lendProjectedYieldUsd)),
        metricOf("Earned so far", usd(sum.lendEarnedUsd)),
        metricOf("Lend principal", usd(sum.lendPrincipalUsd)),
      ])
    }
    case "borrow_capacity": {
      const c = asObject(p.capacity)
      // Answer first: "how much can I borrow" is `Available`, not collateral.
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
      // A risk question is answered by the health factor, not the collateral.
      return compact("position_risk", "Position risk", [
        metricOf("Health factor", healthFactor(b.healthFactor)),
        metricOf("Current LTV", pct(b.currentLtv)),
        metricOf("Collateral", usd(b.collateralValueUsd)),
        metricOf("Borrowed", usd(b.totalBorrowedUsd)),
        metricOf("Available to borrow", usd(b.availableBorrowCapacityUsd)),
      ])
    }
    case "simulate_borrow": {
      const s = asObject(p.simulation)
      const cur = asObject(s.current)
      const proj = asObject(s.projected)
      const interest = asObject(p.interestProjection)
      const interestDays = typeof interest.days === "number" ? ` (${interest.days}d)` : ""
      // Lead with the outcome, not the amount the user already named.
      return compact("position_risk", "Borrow simulation", [
        metricOf("Health factor", healthFactor(cur.healthFactor), healthFactor(proj.healthFactor)),
        metricOf("Risk level", typeof s.riskLevel === "string" ? s.riskLevel : null),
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
        const shocks = (Array.isArray(stress.shocks) ? stress.shocks : []).map(asObject)
        const scenario = shocks
          .map((shock) => `${String(shock.symbol)} ${Number(shock.changePct) > 0 ? "+" : ""}${Number(shock.changePct)}%`)
          .join(", ")
        const positions = stress.positions.map(asObject)
        const moved = positions.filter((row) => row.exposed === true)
        const rows = (moved.length ? moved : positions).map((row, index) => ({
          id: `stress-${index}`,
          icons: marketIcons(stressPairOf(String(row.where ?? ""))),
          cells: [
            String(row.where ?? "Position"),
            `${healthFactor(row.healthFactorBefore) ?? "∞"} → ${healthFactor(row.healthFactorAfter) ?? "∞"}`,
            formatUsdPair(row.collateralUsd, row.collateralAfterUsd)
              .map((figure) => maskAmount(figure, hideAmounts) ?? "$0.00")
              .join(" → "),
            row.liquidated === true
              ? "Liquidated"
              : typeof row.liquidationFallPct === "number"
                ? `${String(row.liquidationFallOf ?? "")} −${row.liquidationFallPct}%`
                : "Safe",
          ],
        }))
        return table("position_risk", scenario ? `Stress test · ${scenario}` : "Stress test", ["Position", "Health factor", "Collateral", "Liquidation at"], rows, [
          metricOf("Lowest health factor", healthFactor(stress.lowestHealthFactorBefore ?? null), healthFactor(stress.lowestHealthFactorAfter ?? null)),
          metricOf("Positions that move", `${moved.length} of ${positions.length}`),
        ].filter((metric): metric is AskAIMetric => metric !== null))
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
      // Other protocols' cached rows (Aave on Avalanche, Base...) are mainnet figures from other networks: they join
      // the card only when the question names that protocol, marked as reference (a Sepolia "Find markets"
      // answer listed four mainnet Aave USDC markets). Token prices always stay.
      const asked = (question ?? "").toLowerCase()
      const providerData = (Array.isArray(p.providerData) ? p.providerData : []).filter((entry) => {
        const result = asObject(entry)
        // No question to go by (an old thread reloaded without its user turn): keep what was saved.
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
      // A rate with the green "+X%" its risk premium adds beside it, as the Borrow, Earn and Loop pages show it, or the
      // range by collateral the Borrow list shows ("+0.51–2.54%", `riskPremiumRangeLabel`).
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
      // Candidate rows come from BOTH the canonical Avana markets (which carry
      // supply/borrow APY + TVL) and the external provider snapshots/prices, so
      // an APY question isn't reduced to a lone token-price row when the lending
      // data lives in `markets`. Each row is scored so dedupe-by-symbol keeps the
      // most useful line: a rated market/pool beats an unrated one, which beats a
      // bare token-price row (price only, redundant with the chart).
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
      // The Sandbox's own markets (a Borrow row is one Spoke): each row's borrowed and draw cap, as the Hub asset page's
      // Spoke distribution shows them. A single TVL column showed a Spoke's draw cap as its TVL.
      // A chain tab's own page rows (`pageRows`) carry the same figures: Sepolia's card read "TVL: No data".
      const spokeFigures = (p.simulated === true || p.pageRows === true) && markets.some((entry) => typeof asObject(entry).kind === "string")
      const NOT_APPLICABLE = "—"
      // Two decimals, as the Spoke distribution table writes them ($4.97M borrowed of a $7.16M draw cap).
      const spokeUsd = (value: unknown) =>
        typeof value === "number" && Number.isFinite(value) ? formatActionUsd(value, { compact: true }) : NOT_APPLICABLE
      // "What does Earn pay" listed Earn rows under Borrowed and Draw cap columns, every cell "—", with no deposits: an Earn-only answer is its own table, Asset · Deposit APY · Deposits · Utilization.
      const marketRows = markets.map(asObject)
      const isEarnRow = (m: Record<string, unknown>) => m.kind === "earn" || m.scope === "lend"
      const isLoopRow = (m: Record<string, unknown>) => m.kind === "loop" || m.scope === "multiply"
      const otherRows = providerData.some((entry) => asObject(entry).kind !== "token_price")
      const leverageOf = (m: Record<string, unknown>) =>
        typeof m.targetLeverage === "number" && Number.isFinite(m.targetLeverage) ? formatMultiple(m.targetLeverage) : null
      const marketRowBase = (m: Record<string, unknown>, index: number) => {
        const label = String(m.symbol ?? m.name ?? m.slug ?? "Market")
        return { id: `market-mkt-${index}`, icons: marketIcons(label), href: marketHref(m), label }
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
      // "Which loop pays most" mixed leverage levels under one Rate column: each Net APY is the Loop list's, at the
      // leverage it states beside it (ETH / GHO 71.23% at its own target, not Portfolio's 1.50×).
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
              // The Loop page's Max LTV, as it writes it (73.5%).
              typeof m.maxLtvPct === "number" && Number.isFinite(m.maxLtvPct) ? formatLtvPct(m.maxLtvPct) : NOT_APPLICABLE,
              String(m.venueLabel ?? m.hubLabel ?? "Avana"),
            ],
          }
        })
        return table("market", "Loop rates", ...withoutEmptyColumns(["Market", "Net APY", "Leverage", "Borrow APY", "Max LTV", "Venue"], loopRows))
      }
      markets.forEach((entry, index) => {
        const m = asObject(entry)
        const label = String(m.symbol ?? m.name ?? m.slug ?? "Market")
        const loopLeverage = isLoopRow(m) ? leverageOf(m) : null
        const loopRate = loopLeverage ? pctApy(m.netApyPct ?? m.apyPct, `at ${loopLeverage}`) : null
        // A Borrow Spoke's rate as the Borrow list shows it: the APY, then its risk premium's "+X%".
        // A chain answer saved before rows carried the APY: its APR read as the APY the pages quote, never as "borrow".
        // A Loop row without its Net APY quotes its borrow cost, named as such.
        const borrowSuffix = isLoopRow(m) ? "borrow APY" : "APY"
        const borrowApy =
          pctApy(m.borrowApyPct, borrowSuffix) ??
          (typeof m.borrowAprPct === "number" && Number.isFinite(m.borrowAprPct)
            ? pctApy(borrowApyPct(m.borrowAprPct), borrowSuffix)
            : null)
        const rate =
          loopRate ??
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
                spokeUsd(m.borrowedUsd),
                spokeUsd(m.drawCapUsd),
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
      // One row per symbol, keeping the highest-scored (Map preserves insertion
      // order, and updating a key keeps its original position).
      const bySymbol = new Map<string, MarketRow>()
      for (const candidate of candidates) {
        const existing = bySymbol.get(candidate.symbol)
        if (!existing || candidate.score > existing.score) bySymbol.set(candidate.symbol, candidate)
      }
      let rows = Array.from(bySymbol.values())
      // The price chart already shows price, so drop bare token-price rows once
      // any richer market/pool row is present (removes the lone "aave $123.38
      // Unavailable" line users saw under an APY answer).
      if (rows.some((row) => !row.isPrice)) rows = rows.filter((row) => !row.isPrice)
      if (spokeFigures) {
        // A table of Spokes is Borrowed and Draw cap: a Hub's Earn row has neither, so it stays out of it (GHO borrow cards ended with "GHO 5.05% APY $61.46M Avana" under Borrowed). The answer still gives its APY.
        const own = rows.filter((row) => row.id.startsWith("market-mkt-"))
        const spokes = own.some((row) => !row.isEarn) ? own.filter((row) => !row.isEarn) : own
        return table(
          "market",
          "Market results",
          ...withoutEmptyColumns(
            ["Market", "Rate", "Borrowed", "Draw cap", "Venue"],
            spokes.map(({ symbol: _symbol, score: _score, isPrice: _isPrice, isEarn: _isEarn, ...row }) => row),
          ),
        )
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

/**
 * Whether a chat belongs on this network's list (askAI.ts `threadOnNetwork`): its own network, or for a chat from before
 * chats carried one, a guest's on Sandbox and a wallet's on Sepolia. Every chat stays stored.
 */
export function threadOnNetwork(thread: { ownerSubject?: string; network?: string }, network: "sandbox" | "sepolia") {
  if (thread.network) return thread.network === network
  return ((thread.ownerSubject ?? "").startsWith("ask-guest:") ? "sandbox" : "sepolia") === network
}

/**
 * Starts a chat on this network, in a project when one is given; a backend from before chats carried a network refuses
 * the argument, so it goes without. A project deleted meanwhile (or a backend without projects) opens it in Recents.
 */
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

const ACTIVE_THREAD_STORAGE_KEY = "avana.ask-ai.active-thread"

const assistantMetadata = () => ({
  unstable_state: null,
  unstable_annotations: [],
  unstable_data: [],
  steps: [],
  custom: {},
})
/** Proposals from a message's tool parts, so the buttons show while the answer still streams. */
function streamedProposals(parts: unknown): ThreadAssistantMessagePart[] {
  if (!Array.isArray(parts)) return []
  return parts.flatMap((part): ThreadAssistantMessagePart[] => {
    const p = asObject(part)
    if (p.type !== "tool-propose_action" && p.type !== "tool-propose_swap") return []
    const proposal = asProposal(p.output)
    return proposal ? [{ type: "data", name: "action-proposal", data: proposal }] : []
  })
}

/**
 * The reply to a question stopped with Stop (`promptMessageId`, turnQueue's cancelled turn) as stopped, not failed: the
 * agent saves an aborted reply as failed, and it read as a red error.
 */
export function markStoppedAnswer(messages: readonly ThreadMessage[], promptMessageId?: string): readonly ThreadMessage[] {
  if (!promptMessageId) return messages
  const promptIndex = messages.findIndex((message) => message.role === "user" && message.id === promptMessageId)
  if (promptIndex < 0) return messages
  const nextQuestion = messages.findIndex((message, index) => index > promptIndex && message.role === "user")
  const end = nextQuestion < 0 ? messages.length : nextQuestion
  return messages.map((message, index) =>
    index > promptIndex && index < end && message.role === "assistant" && message.status?.type === "incomplete"
      ? ({ ...message, status: { type: "incomplete", reason: "cancelled" } } as ThreadMessage)
      : message,
  )
}

/** A GitHub-style table in the answer's words: a header row of cells over its |---| rule. */
export function hasMarkdownTable(text: string): boolean {
  return /^\s*\|?[^\n|]*\|[^\n]*\n\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/m.test(text)
}

export function persistedAssistantParts(
  messageId: string,
  text: string,
  rich?: PersistedRichParts,
  question?: string,
  streamedParts?: unknown,
  hideAmounts = false,
) {
  // What Ask AI looked at comes first, above the words it wrote from it.
  const steps = toolStepsFromParts(streamedParts)
  const parts: ThreadAssistantMessagePart[] = [
    ...(steps.length ? [{ type: "data" as const, name: "tool-activity", data: steps }] : []),
    { type: "text", text },
  ]
  if (rich?.unverifiedFigures?.length) parts.push({ type: "data", name: "unverified", data: rich.unverifiedFigures })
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
  if (rich?.visual)
    parts.push({ type: "data", name: rich.visual.kind === "aave_apy" ? "aave-apy" : "chart", data: rich.visual })
  const wroteOwnTable = hasMarkdownTable(text)
  // Each card's place among the answer's cards: the key its outcome is saved under, so a reload shows the receipt.
  let proposalIndex = 0
  for (const entry of rich?.financialResults ?? []) {
    const payload = asObject(entry.payload)
    const providerData = Array.isArray(payload.providerData) ? payload.providerData : []
    const isSingleTokenPrice =
      entry.kind === "market" && providerData.length === 1 && asObject(providerData[0]).kind === "token_price"
    if (rich?.visual && isSingleTokenPrice) continue
    // The portfolio table appears only when the question asks to see holdings; a plain
    // question ("what is my net value") is answered in the text alone.
    const portfolioCard = entry.kind === "portfolio" ? portfolioCardFor(question) : null
    if (portfolioCard && !portfolioCard.show) continue
    if (entry.kind === "action" || entry.kind === "swap") {
      const index = proposalIndex++
      const proposal = asProposal(entry.payload)
      const outcome = rich?.proposalOutcomes?.[String(index)]
      if (proposal)
        parts.push({ type: "data", name: "action-proposal", data: { ...proposal, saved: { messageId, index, ...(outcome ? { outcome } : {}) } } })
      continue
    }
    const built = buildFinancialCard(entry.kind, entry.payload, question, { hideAmounts })
    if (built && entry.kind === "market" && isUnrelatedLoopCard(built, text)) continue
    const card =
      built && entry.kind === "market" && built.columns && built.rows
        ? { ...built, rows: rowsTheQuestionNeeds(built.columns, built.rows, question, text) }
        : built
    // One table per answer: when the words already hold the table asked for, its data card repeated the same rows
    // under it, with more of them ("top 5 Earn markets in a table": 5 rows, then a card of 8).
    if (card?.rows?.length && wroteOwnTable) continue
    if (card) parts.push({ type: "data", name: "financial-result", data: card })
  }
  // Deterministic mode-run cards render only when the flag is on, so a stray persisted
  // run can never surface in the default experience.
  if (rich?.modeRun && askAiModeRunsEnabled() && shouldBuildModeRunForTurn(rich.modeRun.queryText))
    parts.push({ type: "data", name: "mode-run", data: rich.modeRun })
  // Price charts are market data, not mode-run cards: they show whatever the mode-run flag says.
  for (const widget of rich?.widgets ?? [])
    if (isPriceChartWidget(widget)) parts.push({ type: "data", name: "price-chart", data: widget })
  return parts
}

export function AskAIPageClient({
  onActiveTitleChange,
  onReadyChange,
}: {
  onActiveTitleChange?: (title: string | null) => void
  onReadyChange?: (ready: boolean) => void
} = {}) {
  // This component mounts only after hydration, so initialize the desktop
  // sidebar from the real viewport immediately. Starting at false and opening it
  // in an effect shifted the body skeleton sideways during the final handoff.
  // Both side panels start open only from 1440px: narrower, they left the chat a thin column (at 1024
  // and again at 1280). Below
  // that each opens from its own toggle in the header, and pushes the chat over.
  const [threadsOpen, setThreadsOpen] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia(ASK_AI_PANELS_OPEN_QUERY).matches
      : false,
  )
  const [panelOpen, setPanelOpen] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia(ASK_AI_PANELS_OPEN_QUERY).matches
      : false,
  )
  // This component is mounted client-only (gated on useHydrated in ask-page-client), so reading
  // sessionStorage in the initializer is safe and restores the active thread on the first paint.
  // Only on a return within the app (Borrow → Ask AI): a page load or reload opens a new chat (repeat:
  // reloading /ask reopened the last chat). The chat stays in the list.
  const activeNetwork: "sandbox" | "sepolia" = useIsSandbox() ? "sandbox" : "sepolia"
  // The chat in the address comes first (a reload, a notification's "Open chat"); else the one this tab had open.
  const [urlChat, setUrlChat] = useState(() => (typeof window === "undefined" ? null : chatFromUrl(window.location.search)))
  const [activeThreadId, setActiveThreadId] = useState<string | null>(() => {
    if (typeof window === "undefined") return null
    const stored = storedActiveThread(activeNetwork)
    return urlChat ?? stored
  })
  // A newly created thread is returned before the paginated thread query can
  // include it. Keep that explicit selection stable during the subscription
  // gap instead of falling back to the previous first thread.
  const pendingActiveThreadRef = useRef<string | null>(null)
  // No chat open in this tab: a new one (the first send creates it).
  const [draftThread, setDraftThread] = useState(() => activeThreadId === null)
  // The runtime can retain an older onNew callback for one render. Keep the
  // selected thread in a ref as well, so submitting immediately after New Thread
  // cannot enqueue into the previously selected conversation.
  const activeThreadIdRef = useRef<string | null>(activeThreadId)
  // The person moved to another chat view: its address is a new history entry, so Back returns to this one.
  const pushAddressRef = useRef(false)
  // Counts those moves: a chat created for a question sent before one does not take the screen back.
  const viewRef = useRef(0)
  const [pendingTurn, setPendingTurn] = useState<PendingTurn | null>(null)
  /** The question (`clientRequestId`) whose Stop came before the server had it. */
  const stoppedSendRef = useRef<string | null>(null)
  // The images sent this visit, by their question's saved message id: its bubble keeps them when the saved message
  // carries no image URLs of its own. Released when the page closes.
  const [localImages, setLocalImages] = useState<Record<string, string[]>>({})
  const localImagesRef = useRef(localImages)
  localImagesRef.current = localImages
  // The other files sent this visit (a PDF, a document…), likewise, as chips.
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
  // The right panel ("Your position") is inline from lg; phones get a chip that opens it in a sheet. A proposal slides over it.
  const [panelProposal, setPanelProposal] = useState<AskAIProposal | null>(null)
  const closePanelProposal = useCallback(() => setPanelProposal(null), [])
  // Each network lists its own chats: Sepolia without a wallet listed the Sandbox's (they share the guest session).
  // Read on this side, so a backend from before chats carried a network (no `network` argument) still answers.
  const askNetwork: "sandbox" | "sepolia" = useIsSandbox() ? "sandbox" : "sepolia"
  const askNetworkRef = useRef(askNetwork)
  askNetworkRef.current = askNetwork
  // Projects group chats (F25): the list's Projects section and the chats each open project has read.
  const askProjects = useAskAIProjects(askNetwork)
  const { setDraftProject } = askProjects
  // Pinned and shared chats, and the pop-up and notice their menu entries open.
  const { t } = useTranslation()
  const chatOptions = useAskAIChatOptions(askNetwork)
  const [chatDialog, setChatDialog] = useState<AskAIChatDialog | null>(null)
  const [chatNotice, setChatNotice] = useState<AskAIChatNotice | null>(null)
  const clearChatNotice = useCallback(() => setChatNotice(null), [])
  const {
    results: allThreads,
    status: threadPageStatus,
    loadMore: loadMoreThreads,
  } = usePaginatedQuery(api.askAI.listPage, { status: "active" }, { initialNumItems: 30 })
  const {
    results: allArchivedThreads,
    status: archivedPageStatus,
    loadMore: loadMoreArchivedThreads,
  } = usePaginatedQuery(api.askAI.listPage, { status: "archived" }, { initialNumItems: 20 })
  const threads = useMemo(() => allThreads.filter((thread) => threadOnNetwork(thread, askNetwork)), [allThreads, askNetwork])
  const archivedThreads = useMemo(
    () => allArchivedThreads.filter((thread) => threadOnNetwork(thread, askNetwork)),
    [allArchivedThreads, askNetwork],
  )
  // A page of only the other network's chats shows none here: the next page is read until one shows or none are left,
  // so "No threads yet" never sits over a "Load older threads" button (Sepolia guest).
  useEffect(() => {
    if (threads.length === 0 && threadPageStatus === "CanLoadMore") loadMoreThreads(30)
  }, [threads.length, threadPageStatus, loadMoreThreads])
  useEffect(() => {
    if (archivedThreads.length === 0 && archivedPageStatus === "CanLoadMore") loadMoreArchivedThreads(20)
  }, [archivedThreads.length, archivedPageStatus, loadMoreArchivedThreads])
  // A chat opened from a project or a pin resolves even when Recents has not loaded its page.
  const pinnedThreads = chatOptions.options?.pinned
  const openableThreads = useMemo(
    () => [...threads, ...askProjects.knownThreads, ...(pinnedThreads ?? [])],
    [threads, askProjects.knownThreads, pinnedThreads],
  )
  const resolvedActiveThreadId = openableThreads.some((thread) => thread.threadId === activeThreadId) ? activeThreadId : null
  // Surface the active thread's subject only when the whole initial view is ready.
  const activeThread = openableThreads.find((thread) => thread.threadId === resolvedActiveThreadId)
  const activeThreadTitle = activeThread?.title ?? null
  const liveQuota = useQuery(api.askAI.quota, {})
  // A count read before today's reset is yesterday's: never "1 message left" with a reset already gone by.
  const quota = liveQuota ? currentAskAIQuota(liveQuota) : liveQuota
  // Whether the backend opens a chat with its first message and knows every field sent; unknown until it answers.
  const backendRef = useRef<"older" | "current" | "unknown">("unknown")
  backendRef.current = !liveQuota ? "unknown" : (liveQuota.sendShape ?? 0) >= 2 ? "current" : "older"
  /** The new chat a message is opening, so a second one sent meanwhile goes to it. */
  const openingChatRef = useRef<{ view: number; threadId: Promise<string | null> } | null>(null)
  const siwe = useLiveSiweToken()
  const walletProfile = useQuery(api.wallet.profiles.getMine, siwe?.wallet ? {} : "skip") as
    { preferences?: { name?: string; askAiLastThreadId?: string } } | null | undefined
  const savePreferences = useMutation(api.wallet.profiles.savePreferences)
  // The thread this wallet last viewed on any device: a new tab or another device reopens it.
  const lastViewedThreadId = walletProfile?.preferences?.askAiLastThreadId ?? null
  useClaimGuestThreads(siwe?.wallet ?? null)
  const displayName = walletProfile?.preferences?.name ?? null
  // Sandbox always has its simulated wallet; elsewhere a viewer without a signed-in wallet is a guest.
  const sandbox = useIsSandbox()
  // A guest's Ask AI mounts no wallet session (product-runtime-providers.tsx).
  const identity = useContext(AvanaIdentityContext)
  const hasSession = identity !== null
  // A connected wallet (or the Sandbox's) has positions to wait for; a guest's question is sent at once.
  const walletConnectedRef = useRef(false)
  walletConnectedRef.current = Boolean(identity?.walletId) && (sandbox || Boolean(siwe?.wallet))
  const guest = !sandbox && !siwe?.wallet
  // A guest with no chat on this device to reopen gets the live welcome at once, its composer ready, while the chat
  // list loads: its session exists already (AskAIConvexBoundary), and a send waits for the connection by itself (A8: on Sepolia a guest's list took 17-45 s behind a composer that could not be typed in). The device's own
  // record says it has no chat, so the list that comes almost always agrees; either way the page lands on a new chat.
  const [welcomeAtOnce] = useState(() => guest && !activeThreadId && !hasStoredChats())
  // Sandbox positions live only in this tab: its Portfolio figures go with each question (set in Sandbox alone).
  const sandboxSnapshotRef = useRef<SandboxSnapshot | null>(null)
  const createThread = useMutation(api.askAI.create)
  const renameThread = useMutation(api.askAI.rename)
  const archiveThread = useMutation(api.askAI.archive)
  const unarchiveThread = useMutation(api.askAI.unarchive)
  const enqueueTurn = useMutation(api.askAI.enqueueTurn)
  const cancelQueuedTurn = useMutation(api.askAI.cancelQueuedTurn)
  const retryFailedTurn = useMutation(api.askAI.retryFailedTurn)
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
  // A Sandbox check-in Ask AI set or changed is kept by the tab (ask-ai-sandbox-checkins.ts): applied once, here.
  useEffect(() => {
    if (!sandbox || !messageResults?.length) return
    void applySandboxCheckinChanges(messageResults, Date.now(), resolvedActiveThreadId).catch(() => undefined)
  }, [messageResults, resolvedActiveThreadId, sandbox])
  const turnQueue = useQuery(
    api.askAI.turnQueue,
    resolvedActiveThreadId ? { threadId: resolvedActiveThreadId } : "skip",
  )
  // The page waits only for what decides which chat it opens: the chat list and, for a wallet with chats, the last one
  // viewed (the effect below picks it). The rest fills in place, so nobody waits for it to type (S7-88): the open
  // chat's messages over their skeleton, the archived chats, the quota.
  const selectionReady = draftThread || threads.length === 0 || Boolean(resolvedActiveThreadId)
  const initialDataReady = (threadPageStatus !== "LoadingFirstPage" || welcomeAtOnce) && selectionReady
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
  // Rich assistant parts (cards/sources) come from a separate, non-streamed query
  // (so they aren't re-fetched per streamed token) via a fail-soft subscriber that
  // can't blank the chat if that query errors. Merged into the messages by id.
  // The subscriber remounts per thread (keyed), so stale parts from a previous
  // thread simply go unmatched (message ids are globally unique) until the new
  // thread's parts load — no separate reset effect (which would race the child).
  const [messageParts, setMessageParts] = useState<AskAIMessagePartsRow[]>([])
  const richPartsByMessage = useMemo(
    () => new Map(messageParts.map((row) => [row.messageId, row.parts as PersistedRichParts | undefined])),
    [messageParts],
  )
  // The images each question carried, from their own fail-soft query (askAI.messageImages).
  const [messageImages, setMessageImages] = useState<AskAIMessageImagesRow[]>([])
  const imagesByMessage = useMemo(() => messageImageUrls(messageImages), [messageImages])
  const filesByMessage = useMemo(() => messageFileChips(messageImages), [messageImages])

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return
    const desktop = window.matchMedia(ASK_AI_PANELS_OPEN_QUERY)
    const sync = () => {
      setThreadsOpen(desktop.matches)
      setPanelOpen(desktop.matches)
    }
    sync()
    desktop.addEventListener("change", sync)
    return () => desktop.removeEventListener("change", sync)
  }, [])
  useEffect(() => {
    if (threadPageStatus === "LoadingFirstPage") return
    if (resolvedActiveThreadId) {
      if (pendingActiveThreadRef.current === resolvedActiveThreadId) pendingActiveThreadRef.current = null
      return
    }
    if (draftThread && !activeThreadId) return
    if (activeThreadId && pendingActiveThreadRef.current === activeThreadId) return
    // A chat named in the address may sit past the first page of the list: read on until it shows or none are left.
    if (activeThreadId && activeThreadId === urlChat && threadPageStatus === "CanLoadMore") {
      loadMoreThreads(30)
      return
    }
    if (threadPageStatus === "LoadingMore") return
    // Opening Ask AI lands on a new chat; the chat list reopens any earlier one, and every chat is kept (/ask reopened the most recent chat). Only the chat this tab already had open comes back (sessionStorage).
    activeThreadIdRef.current = null
    setActiveThreadId(null)
    setDraftThread(true)
  }, [activeThreadId, draftThread, loadMoreThreads, resolvedActiveThreadId, threadPageStatus, urlChat])
  // The address follows the open chat, so a reload reopens it and it can be linked to; a new chat has none.
  useEffect(() => {
    if (!contentReady || (activeThreadId && !resolvedActiveThreadId)) return
    if (chatFromUrl(window.location.search) === resolvedActiveThreadId) return
    writeChatAddress(withChatInUrl(window.location.href, resolvedActiveThreadId), pushAddressRef.current)
    pushAddressRef.current = false
  }, [activeThreadId, contentReady, resolvedActiveThreadId])
  // Back and Forward: the chat view that entry held, a new chat where it had none.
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
  // A link to another chat while Ask AI is open (the bell's "Open chat"): that chat opens.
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
    const key = askActiveThreadKey(activeNetwork)
    window.sessionStorage.removeItem(ACTIVE_THREAD_STORAGE_KEY)
    if (activeThreadId) window.sessionStorage.setItem(key, activeThreadId)
    else window.sessionStorage.removeItem(key)
  }, [activeNetwork, activeThreadId])
  // The loading view reads this on the next visit: with chats it opens on the chat skeleton, without on the welcome.
  useEffect(() => {
    if (threadPageStatus === "LoadingFirstPage") return
    try {
      if (threads.length > 0) window.localStorage.setItem(ASK_AI_HAS_CHATS_KEY, "1")
      else window.localStorage.removeItem(ASK_AI_HAS_CHATS_KEY)
    } catch {
      // Storage can be blocked (private mode): the page then opens on the welcome.
    }
  }, [threadPageStatus, threads.length])
  // Remember the viewed thread on the wallet's profile (debounced), so every device reopens it.
  useEffect(() => {
    if (!siwe?.wallet || !resolvedActiveThreadId || resolvedActiveThreadId === lastViewedThreadId) return
    const id = window.setTimeout(() => {
      void savePreferences({ preferences: { askAiLastThreadId: resolvedActiveThreadId } }).catch(() => undefined)
    }, 800)
    return () => window.clearTimeout(id)
  }, [lastViewedThreadId, resolvedActiveThreadId, savePreferences, siwe?.wallet])

  // Settings → Hide balances: the cards' wallet amounts read as dots, as on Portfolio.
  const hideAmounts = useOptionalDisplayPreferences()?.showDollarAmounts === false
  const persistedMessages = useMemo<ThreadMessage[]>(() => {
    // Each answer's cards depend on the question that prompted it (see portfolioCardFor).
    let lastQuestion: string | undefined
    return messageResults.flatMap((message): ThreadMessage[] => {
      const common = {
        id: message.id,
        content: [{ type: "text" as const, text: message.text }],
        createdAt: new Date(message._creationTime),
      }
      if (message.role === "user") {
        lastQuestion = message.text
        // The stored images first; this visit's local copies fill in until the query has them.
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
            // A streamed reply's id changes when it is saved (stream:… → its message id); its key does not, so the
            // thread keeps the same reply on screen and its words keep playing out instead of landing all at once.
            metadata: { ...assistantMetadata(), custom: { renderKey: message.key } },
          },
        ]
      return []
    })
  }, [filesByMessage, hideAmounts, imagesByMessage, localFiles, localImages, messageResults, richPartsByMessage])

  // Chats are always kept: leaving a chat, starting a new one or leaving Ask AI never deletes it,
  // whatever the Memory switch says. Memory only decides whether earlier chats are context for new answers.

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

  // Cmd/Ctrl+K starts a new chat, matching the standard new-chat shortcut.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault()
        void handleNewThread()
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [handleNewThread])

  const sendPrompt = useCallback(
    async (prompt: string, images: readonly AskAISentImage[] = []) => {
      // An image may go alone: the backend saves its own question for it ("What can you tell me about this image?").
      if (!prompt && images.length === 0) return
      // A typed "yes" runs the pending action card, "no" or "cancel" drops it: neither is a new question. A message
      // with an image is always a question.
      if (images.length === 0 && answerPendingProposal(prompt)) return
      const clientRequestId = crypto.randomUUID()
      const startedAt = Date.now()
      // Over the server's limit: the composer keeps such a message; any other way in is told here, not by the server.
      if (isOverAskAILimit(prompt)) {
        setPendingTurn({ id: clientRequestId, clientRequestId, prompt, startedAt, error: { message: tooLongMessage() } })
        return
      }
      // Images show as pictures; any other file (one that carries its name) as a chip.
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
      // The code an answer may draw comes while it is being written.
      void preloadAskAIAnswerParts()
      let opened: (threadId: string | null) => void = () => undefined
      try {
        const view = viewRef.current
        const network = askNetworkRef.current
        const projectId = askProjects.draftProjectIdRef.current as Id<"askAIProjects"> | null
        let threadId = activeThreadIdRef.current
        // Another message is opening this new chat: this one goes to it, or opens its own if that one failed.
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
        // A backend from before `newThread` has the chat opened first.
        if (!threadId && backendRef.current !== "current") {
          threadId = (await createThreadOn(createThread, network, projectId)).threadId
          showThread(threadId)
          opened(threadId)
        }
        // Settings → Ask AI: the model tier and whether the Aave MCP tools join this turn.
        const { askAiModel, askAiAaveData, askAiMemory } = getAppSettings()
        // The uploaded images go on every attempt below: a backend without image support rejects the turn rather
        // than answering as if no image was sent.
        const imageStorageIds = images.map((image) => image.storageId as Id<"_storage">)
        // Each file's name, for its chip in the chat (an image's is not shown); sent only with a file that has one.
        const imageNames = fileChips.length ? images.map((image) => image.name ?? "") : []
        const base = {
          ...(threadId ? { threadId } : { newThread: { network, ...(projectId ? { projectId } : {}) } }),
          prompt,
          clientRequestId,
          model: askAiModel,
          aaveData: askAiAaveData,
          ...(imageStorageIds.length ? { imageStorageIds } : {}),
          ...(imageNames.length ? { imageNames } : {}),
        }
        // Memory on: earlier chats are context for this answer. Sent only when on, so a backend from before the
        // field still takes every other turn.
        const turn = askAiMemory ? { ...base, memory: true } : base
        // Every question waits for the positions (in any language): one sent while they load says so, never a part.
        const positions = await snapshotWhenRead(() => sandboxSnapshotRef.current, {
          expected: walletConnectedRef.current,
        })
        // The Sandbox's own markets go with its positions: Ask AI's backend holds only the chain's ("the cheapest place to borrow WBTC" had no WBTC figures). A failed read sends the positions alone.
        // Earn's totals include the visitor's own deposits, as /earn shows them (rETH $1.83M beside $1.87M).
        const ownDeposits = (positions?.lend ?? []).map((row) => ({ symbol: row.symbol, valueUsd: row.valueUsd }))
        const sandboxTab = Boolean(sandbox && positions && positions.source !== "wallet")
        const noRows: SandboxMarketRow[] = []
        const [markets, earnMarkets] = sandboxTab
          ? await Promise.all([sandboxMarketRows(prompt, ownDeposits).catch(() => noRows), sandboxEarnMarkets(ownDeposits).catch(() => noRows)])
          : [noRows, noRows]
        // The Sandbox's check-ins too: the tab keeps them, so Ask AI can list and change them.
        const checkins =
          sandbox && positions && positions.source !== "wallet"
            ? (await sandboxCheckinRows().catch(() => [])).map(({ id, description, paused }) => ({ id, description, paused }))
            : []
        const withMarkets = positions && markets.length ? { ...positions, markets } : positions
        const withCheckins = withMarkets && checkins.length ? { ...withMarkets, checkins } : withMarkets
        // Every Earn market goes with every question, so "list the Earn markets" in any language has them all.
        const standingSnapshot = withCheckins && earnMarkets.length && !positionsStillLoading(withCheckins) ? { ...withCheckins, earnMarkets } : withCheckins
        // The rest of the attempts are the shapes from before the standing context (rates' premiums, Umbrella APYs,
        // Rewards, prices, Earn markets), so a backend from before it still gets every position.
        const sandboxSnapshot = withCheckins && !positionsStillLoading(withCheckins) ? snapshotBeforeStanding(withCheckins) : withCheckins
        // From the fullest request to the plainest: a backend from before a field (Memory, the wallet snapshot's
        // newer rows, Sandbox Activity) rejects it, and a deployment hides the validator's message behind "Server
        // Error", so each is asked again without the newest field. The same clientRequestId keeps it one turn.
        const attempts: EnqueueTurnArgs[] = []
        if (sandboxSnapshot && positionsStillLoading(sandboxSnapshot)) {
          // "Still loading" with no figure: a backend from before it would read the empty snapshot as zeros, so it is
          // asked without one, as before.
          attempts.push({ ...turn, sandboxSnapshot })
          if (askAiMemory) attempts.push({ ...base, sandboxSnapshot })
          if (askAiMemory) attempts.push(turn)
        } else if (sandboxSnapshot) {
          if (standingSnapshot) attempts.push({ ...turn, sandboxSnapshot: standingSnapshot })
          attempts.push({ ...turn, sandboxSnapshot })
          if (askAiMemory) attempts.push({ ...base, sandboxSnapshot })
          // A backend from before the Sandbox markets and LP totals still gets the positions, LPs included.
          const beforeMarkets = snapshotBeforeMarkets(sandboxSnapshot)
          attempts.push({ ...turn, sandboxSnapshot: beforeMarkets })
          if (askAiMemory) attempts.push({ ...base, sandboxSnapshot: beforeMarkets })
          // A backend from before the unpledged LPs still gets everything else.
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
        // A chain tab's market rows as its pages show them (test-network rates and premiums the backend's own rows lack).
        // Sent first; a backend from before the field gets the same turn without them.
        const pageMarkets = sandbox ? [] : await chainMarketRows(prompt, CHAIN_MARKET_READS).catch(() => [])
        if (pageMarkets.length) attempts.unshift({ ...attempts[0]!, pageMarkets })
        // The asker's zone rides on every question, a Sepolia guest's too, so Ask AI answers times in it and converts
        // when asked ("Time in Congo" got "I don't have the source timezone"). A backend from before it gets
        // the same turn without.
        const timeZone = askerTimeZone()
        if (timeZone) attempts.unshift({ ...attempts[0]!, timeZone })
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
        if (imageUrls.length && typeof promptMessageId === "string")
          setLocalImages((current) => ({ ...current, [promptMessageId]: imageUrls }))
        if (fileChips.length && typeof promptMessageId === "string")
          setLocalFiles((current) => ({ ...current, [promptMessageId]: fileChips }))
        setPendingTurn((current) =>
          current?.clientRequestId === clientRequestId
            ? { ...current, id: String(queued.turnId), promptMessageId: queued.promptMessageId }
            : current,
        )
        // Stop was pressed while the question was still on its way: it had no turn to stop until now.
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

  // Execution is claimed and scheduled by Convex. The browser only reflects the
  // durable state, so tabs, remounts, and duplicate subscriptions cannot run a turn.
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
          // The question's images stay on its bubble while the server's copy of the turn takes over.
          ...(pending?.images?.length && pending.clientRequestId === clientRequestId ? { images: pending.images } : {}),
          ...(pending?.files?.length && pending.clientRequestId === clientRequestId ? { files: pending.files } : {}),
          ...(failed
            ? {
                // A turn the server failed for a missing setting carries its code; any other failure reads generic.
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
        // Exclude the turn currently being generated: while claimQueuedTurn flips it
        // queued -> running, it is optimistically running (pendingTurn) yet still
        // reads "queued" from the server for a beat, which showed it twice.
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

  // The chat's last answer stopped with Stop (turnQueue's cancelled turn): its reply reads "Stopped" and Retry asks again.
  const stoppedTurn = turnQueue?.find((turn) => turn.status === "cancelled") ?? null
  const shownMessages = useMemo(
    () => markStoppedAnswer(persistedMessages, stoppedTurn?.promptMessageId),
    [persistedMessages, stoppedTurn?.promptMessageId],
  )
  const retryStopped = useCallback(async () => {
    if (!stoppedTurn) return
    try {
      await retryFailedTurn({ turnId: stoppedTurn.id })
    } catch {
      // The turn could not be queued again (the day's 50 used, a paused session): send the question as a new message,
      // which shows why.
      await sendPrompt(stoppedTurn.prompt)
    }
  }, [retryFailedTurn, sendPrompt, stoppedTurn])

  /** Retry under a failed message: its turn runs again, or, when it never reached the server, the message is sent again. */
  const retryPending = useCallback(async () => {
    if (!pendingTurn?.error) return
    if (!pendingTurn.promptMessageId) return sendPrompt(pendingTurn.prompt, pendingTurn.sent)
    await retryFailedTurn({ turnId: pendingTurn.id as Id<"askAITurns"> })
    setPendingTurn(null)
  }, [pendingTurn, retryFailedTurn, sendPrompt])

  /** Stop: the running answer, one still waiting for its place, or (from sendPrompt) a question not yet received. */
  const stopAnswer = useCallback(async () => {
    if (pendingTurn && !pendingTurn.promptMessageId && !pendingTurn.error) {
      stoppedSendRef.current = pendingTurn.clientRequestId
      return
    }
    if (!resolvedActiveThreadId) return
    const stopped = await cancelRunningTurn({ threadId: resolvedActiveThreadId })
    // Not running yet, so still queued. It may start in between, or be done: then there is nothing left to stop.
    if (stopped === false && pendingTurn)
      await cancelQueuedTurn({ turnId: pendingTurn.id as Id<"askAITurns"> }).catch(() => cancelRunningTurn({ threadId: resolvedActiveThreadId }))
    setPendingTurn(null)
  }, [cancelQueuedTurn, cancelRunningTurn, pendingTurn, resolvedActiveThreadId])

  // Waiting in line for a place, not being answered yet (askAI.turnQueue).
  const inLine = Boolean(turnQueue?.some((turn) => String(turn.id) === pendingTurn?.id && "waiting" in turn && turn.waiting))
  const messages = useMemo<readonly ThreadMessage[]>(() => {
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
    return [...persistedMessages, ...transient]
  }, [inLine, pendingTurn, shownMessages])

  const runtime = useExternalStoreRuntime({
    messages,
    isRunning: Boolean(pendingTurn && !pendingTurn.error),
    onNew: handleNewMessage,
    onReload: retryPending,
    onCancel: stopAnswer,
    queue: queueAdapter,
    suggestions: ASK_AI_SUGGESTIONS.map((suggestion) => ({ prompt: suggestion.prompt })),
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
  // An old chat that leaves Pinned may sit past the loaded Recents: they are read on until it shows, as
  // for a chat named in the address, so it stays open.
  const keepOpen = (threadId: string) => {
    if (activeThreadIdRef.current === threadId) setUrlChat(threadId)
  }
  const options = chatOptions.options
  const chatActions: AskAIChatActions = {
    pinnedIds: new Set(options?.pinned.map((thread) => thread.threadId)),
    onCopyLink: (threadId) => {
      const share = options?.shares.find((entry) => entry.threadId === threadId)
      if (share) return copyText(askAIShareUrl(share.token), t("Share link copied. Anyone with it can read this chat."))
      copyText(`${window.location.origin}/ask?${ASK_AI_CHAT_PARAM}=${encodeURIComponent(threadId)}`, t("Link copied. Only you can open it."))
    },
    onDelete: (chat) => setChatDialog({ kind: "delete", chat }),
    // On a backend without them (it answers no options) the menus leave these out.
    ...(options
      ? {
          onPin: (threadId: string, pinned: boolean) => {
            keepOpen(threadId)
            orSayFailed(chatOptions.setPinned(threadId, pinned))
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
      <AskAIMessagePartsSubscriber threadId={resolvedActiveThreadId} onData={setMessageParts} />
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
            await askProjects.listProps.onMoveThread(threadId, projectId)
          },
        }}
      />
      <AskAIChatToast notice={chatNotice} onDone={clearChatNotice} />
      <main className={ASK_AI_MAIN_CLASS}>
        <AskAIThreadList
          {...askProjects.listProps}
          chatActions={chatActions}
          pinnedThreads={pinnedThreads}
          onNewThreadInProject={(projectId) => {
            handleNewThread()
            setDraftProject(projectId)
          }}
          open={threadsOpen}
          activeThreadId={resolvedActiveThreadId}
          threads={threads}
          onClose={() => setThreadsOpen(false)}
          onOpen={() => setThreadsOpen(true)}
          onNewThread={handleNewThread}
          onSelectThread={(threadId) => {
            viewRef.current += 1
            if (threadId !== activeThreadIdRef.current) pushAddressRef.current = true
            setPendingTurn(null)
            setDraftThread(false)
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
          onMoveThread={askProjects.listProps.onMoveThread}
          onNewProject={(chat) => setChatDialog({ kind: "project", chat })}
          threadId={resolvedActiveThreadId}
          title={activeThreadTitle && activeThreadTitle !== "New Chat" ? activeThreadTitle : null}
          displayName={displayName}
          guest={guest}
          messagesRemaining={quota ? Math.max(0, quota.limit - quota.used) : null}
          quotaResetsAt={quota?.resetsAt ?? null}
          // The message skeleton only while a chat is opening: a new chat has nothing to load, so it shows the welcome.
          loading={
            (Boolean(activeThreadId) && threadPageStatus === "LoadingFirstPage") ||
            (Boolean(resolvedActiveThreadId) && messagePageStatus === "LoadingFirstPage")
          }
          usage={
            richPartsByMessage.get(
              messageResults.findLast(
                (message) => message.role === "assistant" && Boolean(richPartsByMessage.get(message.id)?.usage),
              )?.id ?? "",
            )?.usage
          }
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
          onRetryStopped={stoppedTurn ? retryStopped : undefined}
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
