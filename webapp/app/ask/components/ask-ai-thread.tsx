"use client"

export { ASK_AI_SUGGESTIONS } from "./ask-ai-suggestions"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { canFocusTypingOnOpen } from "@/app/lib/ui/typing-focus"
import { AskAIToolActivity, type AskAIToolStep } from "./ask-ai-tool-activity"
import { AskAIImageViewer, useImageViewer } from "./ask-ai-image-viewer"
import { publishAskAIContextUsage } from "./ask-ai-environment-store"
import { AskAIActionProposal, type AskAIProposal } from "./ask-ai-action-proposal"
import { ASK_AI_PROPOSAL_PENDING_EVENT, AskAIVoiceBar, AskAIVoiceButton, useVoiceInput } from "./ask-ai-voice"
import { ASK_AI_COMPOSE_EVENT, AskAIPositionChip, AskAISettingsMenu } from "./ask-ai-side-panel"
import { type ThreadMessage, ThreadPrimitive } from "@assistant-ui/react"
import { useMutation } from "convex/react"
import Link from "next/link"
import { ArrowDown, ArrowUp, Check, ChevronDown, Copy, FileText, MoreHorizontal, RefreshCw, Square, ThumbsDown, ThumbsUp, X } from "lucide-react"
import { AskAIChatMenu, type AskAIChatActions, type AskAIChatRef } from "./ask-ai-chat-menu"
import { splitAskAIFollowUp } from "../follow-up"
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import type { MouseEvent as ReactMouseEvent, ReactNode } from "react"
import { AvanaIdentityContext } from "@/app/lib/avana-session/avana-sessions-context"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import { networkModeFor } from "@/app/lib/network-mode/modes"
import { flushSync } from "react-dom"
import {
  AskAIAttachButton,
  AskAIImageTray,
  imageFilesFrom,
  useAskAIImageAttachments,
  type AskAISentImage,
} from "./ask-ai-attachments"
import { formatDate } from "@/app/lib/format"
import { ASK_AI_CONFIG } from "@/convex/lib/askAI/config"
import { Chart } from "@/components/elements/chart"
import { ErrorState } from "@/components/elements/error-state"
import { AskAIPausedNote } from "./ask-ai-paused-note"
import { FeedbackDialog } from "@/components/elements/feedback-dialog"
import {
  Composer as ElementComposer,
  ComposerActions,
  ComposerBar,
  ComposerToolbar,
} from "@/components/elements/composer"
import { ThinkingIndicator } from "@/components/elements/thinking-indicator"
import { AskAIThreadSkeleton } from "./ask-ai-skeleton"
import { readAskAIEarlyText, resumeAskAIEarlyInput, takenAskAIEarlyText } from "./ask-ai-early-text"
import { ASK_AI_GREETING_CLASS, ASK_AI_WELCOME_CLASS } from "./ask-ai-frame"
import { MessageQueue } from "@/components/elements/message-queue"
import { RetrievalChunks, type RetrievalChunk } from "@/components/elements/retrieval-chunks"
import { Sources, type Source } from "@/components/elements/sources"
import { LazyAskAIMarkdown, LazyAskAiRunCards, preloadAskAIMarkdown, useAskAIMarkdownReady } from "./ask-ai-lazy"
import { settleMarkdown, useRevealedText } from "./ask-ai-reveal"
import { AskAIAaveChart } from "./ask-ai-aave-chart"
import { isPriceChartWidget, LazyAskAIPriceChart } from "./ask-ai-price-chart-lazy"
import type { AaveApyVisual } from "@/convex/lib/askAI/aaveMcp"
import { sanitizeAskAISources } from "@/convex/lib/askAI/sources"
import { api } from "@/convex/_generated/api"
import type { AskAIUsage } from "@/convex/lib/askAI/chatProtocol"
import { formatAskAIMessageTimestamp } from "@/app/lib/ask-ai/message-timestamp"
import { askAIGreetingPick, forgetAskAIGreetingPick, formatAskAIGreeting, nextAskAIGreetingPick } from "@/app/lib/ask-ai/greeting"
import { cn } from "@/lib/utils"
import { AskAIStarterRows } from "./ask-ai-starter-rows"
import { ASK_AI_ANSWER_ATTR, ASK_AI_QUOTE_EVENT, AskAIQuoteBlock, AskAIQuoteButton, formatAskAIQuotes, splitAskAIQuotes } from "./ask-ai-quote"
import { AskAISidebarGlyph } from "./ask-ai-rail"
import { AskAIFinancialResultCard, type AskAIFinancialResult } from "./ask-ai-financial-result-card"
import type { AskAiRun } from "@/convex/lib/askAI/modeRun"
import { askAIQuestionTops, askAITableUnderPill, isAskAIThreadAtBottom, previousAskAIQuestionTop } from "./ask-ai-phone-scroll"

const FEEDBACK_REASONS = ["Incorrect", "Outdated data", "Not helpful", "Missing context", "Unsafe", "Other"]


// User-facing error copy, keyed by the ConvexError `code` thrown server-side.
// Never surface raw error text (it can leak function paths / request ids).
export const ASK_AI_ERROR_COPY: Record<string, string> = {
  ASK_AI_GENERATION_FAILED: "Avana couldn't finish this answer. Please try again.",
  ASK_AI_ATTACHMENT_FAILED: "We couldn't read that attachment. Remove it and try again.",
  // A file Ask AI does not take, or over 50 MB (the server's own words name which).
  ASK_AI_ATTACHMENT_REFUSED: "File type not supported",
  // Ask AI's one limit, 50 messages a day per person (the server's own words name the number).
  ASK_AI_RATE_LIMITED:
    "You've used today's Ask AI messages. Your chats stay open to read, and you can send again after the daily reset.",
  ASK_AI_UNAVAILABLE: "Ask AI is temporarily unavailable. Please try again shortly.",
  ASK_AI_NOT_CONFIGURED: "Ask AI is not set up on this server yet: its AI model key is missing. Contact Avana Support.",
  ASK_AI_PAUSED:
    "Ask AI is paused for this session because of unusually fast activity. Everything else in Avana works as normal.",
}
export const FALLBACK_ASK_AI_ERROR = "Something went wrong generating this answer. Please try again."

/** `pausedUntil`: when the bot guard's pause ends (ASK_AI_PAUSED only). */
export type FriendlyAskAIError = { code?: string; message: string; pausedUntil?: number }

/** The end of the bot guard's pause an error carries, or null when it is not ASK_AI_PAUSED. */
export function askAIPausedUntil(rawError: unknown): number | null {
  if (!rawError || typeof rawError !== "object") return null
  const err = rawError as { code?: unknown; pausedUntil?: unknown }
  return err.code === "ASK_AI_PAUSED" && typeof err.pausedUntil === "number" && Number.isFinite(err.pausedUntil)
    ? err.pausedUntil
    : null
}

/** A message over the server's limit (`ASK_AI_CONFIG.maxInputCharacters`, counted as the server counts it: trimmed). */
export function isOverAskAILimit(prompt: string): boolean {
  return prompt.trim().length > ASK_AI_CONFIG.maxInputCharacters
}

// Normalizes an unknown thrown value into a user-safe { code, message }. Reads
// the ConvexError payload (`error.data`) when present; otherwise falls back to
// generic copy. Never returns raw `String(error)`.
export function toFriendlyAskAIError(error: unknown): FriendlyAskAIError {
  const data = (error as { data?: unknown } | null | undefined)?.data
  if (data && typeof data === "object") {
    const record = data as { code?: unknown; message?: unknown }
    const code = typeof record.code === "string" ? record.code : undefined
    const message =
      typeof record.message === "string" && record.message.trim()
        ? record.message
        : ((code ? ASK_AI_ERROR_COPY[code] : undefined) ?? FALLBACK_ASK_AI_ERROR)
    const pausedUntil = askAIPausedUntil(data)
    if (code && pausedUntil !== null) return { code, message, pausedUntil }
    return code ? { code, message } : { message }
  }
  return { message: FALLBACK_ASK_AI_ERROR }
}

// Resolves the detail line for the error card from a message `status.error`
// value (our FriendlyAskAIError, or nothing for a persisted failed turn).
export function resolveAskAIErrorDetail(rawError: unknown): string {
  if (rawError && typeof rawError === "object") {
    const err = rawError as { code?: unknown; message?: unknown }
    if (typeof err.message === "string" && err.message.trim()) return err.message
    if (typeof err.code === "string" && ASK_AI_ERROR_COPY[err.code]) return ASK_AI_ERROR_COPY[err.code]
  }
  return FALLBACK_ASK_AI_ERROR
}

// Live "thinking" status line (assistant-ui element) with elapsed time, shown before the first token.
const WORKING_IT_OUT = { label: "Working it out…", orb: "solving" } as const
const STILL_THINKING = { label: "Still thinking…", orb: "composing" } as const

function ThinkingIndicatorLive({ label = "Thinking…", since }: { label?: string; since?: number }) {
  const { t } = useTranslation()
  // Counts from the question, so the clock does not restart when the saved reply replaces the placeholder.
  const [start] = useState(() => (since !== undefined && since <= Date.now() ? since : Date.now()))
  const [seconds, setSeconds] = useState(() => Math.max(0, Math.round((Date.now() - start) / 1000)))
  useEffect(() => {
    const timer = setInterval(() => setSeconds(Math.max(0, Math.round((Date.now() - start) / 1000))), 1000)
    return () => clearInterval(timer)
  }, [start])
  // The line moves on while the wait goes on, each stage with its own orb: thinking, then working it out.
  const stage = label !== "Thinking…" ? null : seconds >= 9 ? STILL_THINKING : seconds >= 4 ? WORKING_IT_OUT : null
  return (
    <ThinkingIndicator
      label={stage ? t(stage.label) : t(label)}
      orb={stage?.orb ?? "working"}
      elapsed={`${seconds}s`}
      className="py-3"
    />
  )
}

function DirectMessageTimestamp({
  createdAt,
  align = "left",
}: {
  createdAt?: Date
  align?: "left" | "right" | "inline"
}) {
  if (!(createdAt instanceof Date) || Number.isNaN(createdAt.getTime())) return null
  return (
    <time
      dateTime={createdAt.toISOString()}
      className={`px-2 py-1.5 text-xs leading-none text-muted-foreground ${
        align === "right" ? "self-end" : align === "left" ? "self-start" : "self-center"
      }`}
    >
      {formatAskAIMessageTimestamp(createdAt)}
    </time>
  )
}

/** The images a user message carries (`metadata.custom.images`, set by the page client): storage or local URLs. */
export function userMessageImages(message: ThreadMessage): string[] {
  const images = (message.metadata?.custom as { images?: unknown } | undefined)?.images
  return Array.isArray(images) ? images.filter((url): url is string => typeof url === "string" && url.length > 0) : []
}

/** A file sent with a question that is not an image (a PDF, a document, text…), shown as a chip with its name. */
export type AskAIFileChip = { url: string; name: string }

/** The files a user message carries (`metadata.custom.files`, set by the page client). */
export function userMessageFiles(message: ThreadMessage): AskAIFileChip[] {
  const files = (message.metadata?.custom as { files?: unknown } | undefined)?.files
  if (!Array.isArray(files)) return []
  return files.flatMap((file) => {
    const { url, name } = (file && typeof file === "object" ? file : {}) as { url?: unknown; name?: unknown }
    return typeof url === "string" && url.length > 0 ? [{ url, name: typeof name === "string" && name ? name : "File" }] : []
  })
}

/** A question taller than this (about nine lines) folds, with a fade and "Show more", as the Claude app's do. */
const USER_CLAMP_PX = 216
/** The input at one line of text (24 px and its padding), with a little room for zoom. */
const ONE_LINE_PX = 44

/** The person's words in the bubble: a long question folds under a fade until "Show more" opens it. */
function UserBubbleText({ text }: { text: string }) {
  const { t } = useTranslation()
  const ref = useRef<HTMLDivElement>(null)
  const [long, setLong] = useState(false)
  const [open, setOpen] = useState(false)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => setLong(el.scrollHeight > USER_CLAMP_PX + 24)
    measure()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [text])
  const folded = long && !open
  return (
    <>
      <div
        ref={ref}
        className={cn(
          "whitespace-pre-wrap break-words",
          folded && "overflow-hidden [mask-image:linear-gradient(to_bottom,black_55%,transparent)]",
        )}
        style={folded ? { maxHeight: USER_CLAMP_PX } : undefined}
        data-testid="ask-ai-user-text"
      >
        {text}
      </div>
      {long ? (
        <button
          type="button"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          data-testid="ask-ai-show-more"
          className="mt-2 self-start text-[14px] leading-5 text-foreground underline-offset-2 hover:underline"
        >
          {open ? t("Show less") : t("Show more")}
        </button>
      ) : null}
    </>
  )
}

/**
 * The person's message, as the Claude app shows it (Josue, 23 Dec F22): its images first, a row of rounded
 * thumbnails on the right that wraps, then a soft grey bubble with no border, its quotes first (muted, behind a rule)
 * and then the words, a long one folded under "Show more".
 */
export function DirectUserMessage({ message }: { message: ThreadMessage }) {
  const { t } = useTranslation()
  const text = message.content
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("\n")
  const { quotes, body } = splitAskAIQuotes(text)
  const images = userMessageImages(message)
  const files = userMessageFiles(message)
  const viewer = useImageViewer()
  return (
    <div className="group/msg relative mx-auto flex w-full max-w-[var(--thread-max-width)] flex-col items-end gap-2 px-2 py-2 text-[15px] leading-6 tracking-normal md:text-[16px] md:leading-[26px]">
      {files.length ? (
        <div className="flex max-w-[92%] flex-wrap justify-end gap-2 md:max-w-[85%]" data-testid="ask-ai-user-files">
          {files.map((file, index) => (
            <a
              key={`${index}-${file.url}`}
              href={file.url}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`${t("Open file")}: ${file.name}`}
              className="flex h-14 w-44 items-center gap-2 overflow-hidden rounded-xl border border-border/60 bg-muted px-3 transition hover:bg-muted/70"
            >
              <FileText className="size-5 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0 truncate text-xs leading-4 text-foreground" title={file.name}>
                {file.name}
              </span>
            </a>
          ))}
        </div>
      ) : null}
      {images.length ? (
        // Three to a row across the column, as the Claude app sets them; more wrap to the next row.
        <div className="flex w-full flex-wrap justify-end gap-2" data-testid="ask-ai-user-images">
          {images.map((url, index) => (
            <button
              key={`${index}-${url}`}
              type="button"
              onClick={() => viewer.open(index)}
              aria-label={t("Open image")}
              className="block aspect-[16/9] w-[calc((100%-1rem)/3)] max-w-64 overflow-hidden rounded-xl border border-border/50 bg-muted transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- storage and local object URLs: next/image cannot load them. */}
              <img src={url} alt="" loading="lazy" className="size-full object-cover" />
            </button>
          ))}
          <AskAIImageViewer images={images} index={viewer.index} onIndexChange={viewer.open} onClose={viewer.close} />
        </div>
      ) : null}
      {/* An image sent without words has no bubble until the saved question (the backend's own words) arrives. */}
      {text.trim() ? (
        <div
          className="flex max-w-[85%] flex-col gap-2 rounded-2xl bg-muted px-4 py-3 text-foreground md:max-w-[75%] md:px-[18px] md:py-3.5"
          data-testid="ask-ai-user-bubble"
        >
          {quotes.map((quote, index) => (
            <AskAIQuoteBlock key={index} text={quote} />
          ))}
          {body ? <UserBubbleText text={body} /> : null}
        </div>
      ) : null}
      <DirectMessageTimestamp createdAt={message.createdAt} align="right" />
    </div>
  )
}

// Sources renders collapsed by default and expands on click. It owns its open state so the
// disclosure actually works — it was previously rendered with a hardcoded open={false} and a
// no-op onOpenChange, which left the pill permanently shut and its links unreachable.
/** Says which figures of an answer the data it read does not account for, so none passes as the wallet's own. */
function UnverifiedFigures({ figures }: { figures: string[] }) {
  const { t } = useTranslation()
  return (
    <p className="text-[12px] leading-4 text-muted-foreground" data-testid="ask-ai-unverified">
      {t("Not found in your data, check before relying on it: {figures}").replace("{figures}", figures.join(", "))}
    </p>
  )
}

function SourcesPart({ sources }: { sources: Source[] }) {
  const [open, setOpen] = useState(false)
  return <Sources sources={sanitizeAskAISources(sources)} open={open} onOpenChange={setOpen} className="max-w-none" />
}

/** A reply still being written is played out word by word (`useRevealedText`); a finished one shows whole. */
function StreamingText({
  text,
  streaming,
  onPlayingChange,
}: {
  text: string
  streaming: boolean
  /** Told while the words are still playing out, so the reply's actions wait for its last word. */
  onPlayingChange?: (playing: boolean) => void
}) {
  const [visible, playing] = useRevealedText(text, streaming)
  // Set once: the reply written in this visit keeps its word spans, so its last words finish fading.
  const written = useRef(streaming).current
  useEffect(() => {
    onPlayingChange?.(playing)
  }, [playing, onPlayingChange])
  return <LazyAskAIMarkdown text={playing ? settleMarkdown(visible) : visible} fade={written} />
}

function DirectAssistantPart({
  part,
  streaming,
  live,
  onPlayingChange,
}: {
  part: ThreadMessage["content"][number]
  streaming?: boolean
  /** The thread's latest answer, written a moment ago: only its action card answers a "yes". */
  live?: boolean
  onPlayingChange?: (playing: boolean) => void
}) {
  if (part.type === "text")
    return <StreamingText text={part.text} streaming={Boolean(streaming)} onPlayingChange={onPlayingChange} />
  if (part.type !== "data") return null
  if (part.name === "tool-activity")
    return <AskAIToolActivity steps={part.data as AskAIToolStep[]} streaming={Boolean(streaming)} />
  if (part.name === "financial-result") return <AskAIFinancialResultCard result={part.data as AskAIFinancialResult} />
  if (part.name === "mode-run") return <LazyAskAiRunCards run={part.data as AskAiRun} />
  if (part.name === "aave-apy") return <AskAIAaveChart visual={part.data as AaveApyVisual} />
  if (part.name === "price-chart")
    return isPriceChartWidget(part.data) ? <LazyAskAIPriceChart widget={part.data} /> : null
  if (part.name === "chart") {
    const data = part.data as { label: string; value: string; points: number[]; delta?: string }
    return <Chart {...data} visibleCount={data.points.length} variant="line" className="max-w-md" />
  }
  if (part.name === "action-proposal") return <AskAIActionProposal proposal={part.data as AskAIProposal} live={live} />
  if (part.name === "sources") return <SourcesPart sources={part.data as Source[]} />
  if (part.name === "unverified") return <UnverifiedFigures figures={part.data as string[]} />
  if (part.name === "retrieval") {
    const data = part.data as { query: string; chunks: RetrievalChunk[] }
    return (
      <RetrievalChunks
        query={data.query}
        chunks={data.chunks}
        visibleCount={data.chunks.length}
        searching={false}
        className="max-w-none"
      />
    )
  }
  return null
}

function isRenderableAssistantPart(part: ThreadMessage["content"][number]) {
  if (part.type === "text") return part.text.trim().length > 0
  if (part.type !== "data") return false
  return ["tool-activity", "financial-result", "action-proposal", "mode-run", "chart", "aave-apy", "price-chart", "sources", "retrieval", "unverified"].includes(part.name)
}

/** A reply's stable key: the same while it streams and once it is saved (its id changes between the two). */
function messageRenderKey(message: ThreadMessage): string {
  const renderKey = (message.metadata?.custom as { renderKey?: unknown } | undefined)?.renderKey
  return typeof renderKey === "string" && renderKey ? renderKey : message.id
}

/**
 * An answer stopped with Stop: a neutral "Stopped" with the error's Retry control (24 Dec QA: a red "The response
 * stopped" read as a fault). Stopped before its first word, the message is given back; with words on screen it counts.
 */
export function AskAIStoppedNote({ onRetry }: { onRetry?: () => void | Promise<void> }) {
  const { t } = useTranslation()
  return (
    <div
      role="status"
      data-testid="ask-ai-stopped-note"
      className="flex w-full max-w-sm items-center gap-2.5 rounded-2xl bg-muted px-4 py-3 text-sm text-muted-foreground"
    >
      <Square className="size-3.5 shrink-0 fill-current" aria-hidden />
      <p>{t("Stopped")}</p>
      {onRetry ? (
        <button
          type="button"
          onClick={() => void onRetry()}
          className="ms-auto flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium text-foreground transition-colors hover:bg-background/60"
        >
          <RefreshCw className="size-3" aria-hidden />
          {t("Retry")}
        </button>
      ) : null}
    </div>
  )
}

/** A card older than this no longer answers a "yes": the request it came from is stale. */
const LIVE_CARD_MS = 15 * 60 * 1000

function DirectAssistantMessage({
  message,
  threadId,
  onRetry,
  onRetryStopped,
  latest = false,
  thinkingSince,
  onFollowUp,
}: {
  message: ThreadMessage
  threadId: string | null
  onRetry: () => void | Promise<void>
  /** Asks a stopped answer's question again; none on an older answer. */
  onRetryStopped?: () => void | Promise<void>
  /** Sends the answer's suggested next question; only the latest answer gets it. */
  onFollowUp?: (prompt: string) => void
  /** The last message in the thread. */
  latest?: boolean
  /** When the question was sent: the thinking clock counts from it. */
  thinkingSince?: number
}) {
  const { t } = useTranslation()
  const [mountedAt] = useState(() => Date.now())
  const live = latest && message.createdAt instanceof Date && mountedAt - message.createdAt.getTime() < LIVE_CARD_MS
  const submitFeedback = useMutation(api.askAI.submitFeedback)
  const [feedbackOpen, setFeedbackOpen] = useState(false)
  const [selected, setSelected] = useState<string[]>([])
  const [note, setNote] = useState("")
  const [sent, setSent] = useState(false)
  const [copied, setCopied] = useState(false)
  const [helpful, setHelpful] = useState(false)
  // The copy and feedback row waits until the reply's last word has played out.
  const [playing, setPlaying] = useState(false)
  const copyResetRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => void (copyResetRef.current && clearTimeout(copyResetRef.current)), [])
  // The suggested next question comes off the last text part; everything else renders as written.
  const lastTextIndex = message.content.findLastIndex((part) => part.type === "text")
  const lastText = message.content[lastTextIndex]
  const split = lastText?.type === "text" ? splitAskAIFollowUp(lastText.text) : null
  const followUp = split?.followUp ?? null
  const content =
    split && lastText?.type === "text" && split.text !== lastText.text
      ? message.content.map((part, index) => (index === lastTextIndex ? { ...lastText, text: split.text } : part))
      : message.content
  const responseText = content
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("\n")
  const status = "status" in message ? message.status : undefined
  const complete = status?.type === "complete"
  const failed = status?.type === "incomplete"
  // Stopped with Stop: a calm "Stopped", not an error.
  const stopped = status?.type === "incomplete" && status.reason === "cancelled"
  const errorValue = failed && status && "error" in status ? status.error : undefined
  // Ask AI's bot guard paused this session: a calm note with the time it ends, no Retry.
  const pausedUntil = askAIPausedUntil(errorValue)
  const persisted = !message.id.endsWith("-assistant")
  const renderableContent = content.filter(isRenderableAssistantPart)
  return (
    // No bubble: the answer reads across the column (Josue, 23 Dec F22, as the Claude app's do); its words can be quoted.
    <div className="group/msg px-2 text-[15px] leading-[25px] tracking-normal text-foreground md:text-[16px] md:leading-[26px]" {...{ [ASK_AI_ANSWER_ATTR]: "" }}>
      <div className="flex flex-col gap-4" aria-live="polite" aria-atomic="false">
        {renderableContent.length === 0 && !failed ? (
          // An assistant bubble with no content and no error is always still
          // working: the transient running turn, a streaming turn before its
          // first token (a long web search can sit here for many seconds), or
          // the brief gap before rich parts merge in. Keep the live indicator
          // for all of them so the chat never shows a blank turn.
          <ThinkingIndicatorLive since={thinkingSince} />
        ) : (
          // Keyed by place, not message id: the id changes when the streamed reply is saved, and a remount would show
          // the rest of the text at once.
          renderableContent.map((part, index) => (
            <DirectAssistantPart
              key={`${part.type}-${index}`}
              part={part}
              streaming={message.status?.type === "running"}
              live={live}
              onPlayingChange={part.type === "text" ? setPlaying : undefined}
            />
          ))
        )}
        {failed && pausedUntil !== null ? (
          <AskAIPausedNote until={pausedUntil} />
        ) : stopped ? (
          <AskAIStoppedNote onRetry={onRetryStopped} />
        ) : failed ? (
          <ErrorState
            title={t("The response stopped")}
            detail={t(resolveAskAIErrorDetail(errorValue))}
            retrying={false}
            onRetry={persisted ? undefined : () => void onRetry()}
          />
        ) : null}
        {complete && persisted && !playing && responseText.trim() ? (
          <div className="flex flex-col items-start gap-2">
            <div className="flex items-center gap-2 text-muted-foreground">
              {!feedbackOpen && !sent ? (
                <>
                  <button
                    type="button"
                    aria-label={t("Copy answer")}
                    onClick={() => {
                      // As the app's other Copy buttons: a browser that refuses the clipboard (NotAllowedError, an
                      // unfocused tab) leaves the icon as it was, never an uncaught error (24 Dec QA).
                      void navigator.clipboard
                        ?.writeText(responseText)
                        .then(() => {
                          setCopied(true)
                          if (copyResetRef.current) clearTimeout(copyResetRef.current)
                          copyResetRef.current = setTimeout(() => setCopied(false), 2000)
                        })
                        .catch(() => {})
                    }}
                    className="inline-flex size-8 items-center justify-center rounded-md hover:bg-muted hover:text-foreground"
                  >
                    {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
                  </button>
                  <button
                    type="button"
                    aria-label={t("Mark answer as helpful")}
                    disabled={helpful || !threadId}
                    onClick={async () => {
                      if (!threadId) return
                      await submitFeedback({ threadId, messageId: message.id, categories: ["Helpful"] })
                      setHelpful(true)
                    }}
                    className="inline-flex size-8 items-center justify-center rounded-md hover:bg-muted hover:text-foreground disabled:opacity-50"
                  >
                    <ThumbsUp className="size-4" />
                  </button>
                  <button
                    type="button"
                    aria-label={t("Report a problem with this answer")}
                    onClick={() => setFeedbackOpen(true)}
                    className="inline-flex size-8 items-center justify-center rounded-md hover:bg-muted hover:text-foreground"
                  >
                    <ThumbsDown className="size-4" />
                  </button>
                </>
              ) : null}
              <DirectMessageTimestamp createdAt={message.createdAt} align="inline" />
            </div>
            {feedbackOpen || sent ? (
              <FeedbackDialog
                reasons={FEEDBACK_REASONS}
                selected={selected}
                note={note}
                sent={sent}
                onToggleReason={(reason) =>
                  setSelected((current) =>
                    current.includes(reason) ? current.filter((item) => item !== reason) : [...current, reason],
                  )
                }
                onNoteChange={setNote}
                onSubmit={async () => {
                  if (!threadId) return
                  await submitFeedback({ threadId, messageId: message.id, categories: selected, note })
                  setSent(true)
                }}
              />
            ) : null}
            {followUp && onFollowUp ? (
              <button
                type="button"
                onClick={() => onFollowUp(followUp)}
                data-testid="ask-ai-follow-up"
                className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border/60 bg-card px-3.5 py-1.5 text-left text-[14px] leading-5 text-foreground transition-colors hover:bg-muted"
              >
                <ArrowUp className="size-4 shrink-0 rotate-45 text-muted-foreground" aria-hidden />
                <span className="truncate">{followUp}</span>
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  )
}

/** When the day's messages reset: "Messages reset at 7:00 PM", or tomorrow when the time is not known. */
function resetLine(t: (key: string) => string, resetsAt: number | null | undefined): string {
  return resetsAt != null && Number.isFinite(resetsAt)
    ? t("Messages reset at {time}").replace("{time}", formatDate(new Date(resetsAt), { hour: "numeric", minute: "2-digit" }))
    : t("Your messages reset tomorrow")
}

// Warm, in-voice quota nudge above the composer: a gentle heads-up as messages run low, and, once they're used up, the
// one card in place of the composer (Josue, 23 Dec: the greyed-out box beside it said the same thing twice).
export function QuotaNudge({ remaining, resetsAt }: { remaining: number; resetsAt?: number | null }) {
  const { t } = useTranslation()
  if (remaining > 4) return null
  if (remaining > 0) {
    return (
      <div className="mx-auto w-full max-w-[var(--thread-max-width)] rounded-2xl border border-border/60 bg-muted/40 px-4 py-2.5 text-center text-sm text-foreground">
        {t(
          remaining === 1
            ? "Just a heads up, you have {count} message left today. Let’s make them count."
            : "Just a heads up, you have {count} messages left today. Let’s make them count.",
        ).replace("{count}", String(remaining))}
      </div>
    )
  }
  return (
    <div
      className="mx-auto flex w-full max-w-[var(--thread-max-width)] flex-col items-center gap-2.5 rounded-2xl border border-border/60 bg-muted/40 px-4 py-3 text-center text-sm text-foreground"
      data-testid="ask-ai-quota-out"
    >
      <span>{t("That’s all your messages for today. The Avana team can keep helping in the Support Center.")}</span>
      <span className="text-muted-foreground">{resetLine(t, resetsAt)}</span>
      <Link
        href="/support-center"
        className="inline-flex items-center rounded-full bg-foreground px-4 py-1.5 text-[14px] font-normal leading-5 text-background transition hover:opacity-90"
      >
        {t("Open Support Center")}
      </Link>
    </div>
  )
}

export function Composer({
  usage,
  disabled = false,
  running,
  value,
  onChange,
  onSend,
  onCancel,
  resetsAt = null,
  compact = false,
  pill = false,
  footer = null,
}: {
  usage?: AskAIUsage
  /** A chat with messages: the input is one thin line while the user reads, and opens up to type. */
  compact?: boolean
  /**
   * A new chat: one thin line with its buttons inside it (Josue, 23 Dec, as ChatGPT's). Words that wrap, a file, a drop
   * or dictation open the full box, which then only grows with the text and stays open until the message is gone.
   */
  pill?: boolean
  /** The status row under the input. */
  footer?: ReactNode
  disabled?: boolean
  running: boolean
  value: string
  onChange: (value: string) => void
  onSend: (prompt: string, images?: AskAISentImage[]) => void | Promise<void>
  onCancel: () => void | Promise<void>
  /** When the day's messages come back. */
  resetsAt?: number | null
}) {
  const { t } = useTranslation()
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => resumeAskAIEarlyInput(textareaRef.current), [])
  const attachments = useAskAIImageAttachments()
  const [dragging, setDragging] = useState(false)
  // Send waits for the images still uploading, and for a failed one to be taken out.
  const imagesBlock = attachments.busy || attachments.failed
  const hasReadyImage = attachments.drafts.some((draft) => draft.status === "ready")
  // No length limit a person meets (the 2,000 cap went, Josue 23 Dec 2026). Past the storage bound (100,000 characters,
  // ~25 pages) a message stays in the box with a note rather than being sent to fail (G1, 22 Dec: "Server Error" lines).
  const tooLong = isOverAskAILimit(value)
  // When a spoken message's answer shows an action card, the mic opens again by itself to hear "yes" or "no". The
  // message itself waits for Send (Josue, 21 Dec: a pause was sending half a sentence). Typing at any point takes over.
  const sentByVoiceRef = useRef(false)
  const submittingRef = useRef(false)
  const voice = useVoiceInput({ value, onChange })
  // Words quoted from an answer (Quote over a selection): they go first in the message, as "> " lines.
  const [quotes, setQuotes] = useState<string[]>([])
  useEffect(() => {
    const onQuote = (event: Event) => {
      const text = (event as CustomEvent<unknown>).detail
      if (typeof text !== "string" || !text.trim()) return
      setQuotes((current) => [...current, text.trim()])
      textareaRef.current?.focus()
    }
    window.addEventListener(ASK_AI_QUOTE_EVENT, onQuote)
    return () => window.removeEventListener(ASK_AI_QUOTE_EVENT, onQuote)
  }, [])
  const voiceRef = useRef(voice)
  voiceRef.current = voice
  useEffect(() => {
    const onPending = () => {
      if (!sentByVoiceRef.current || voiceRef.current.recording || !voiceRef.current.supported) return
      sentByVoiceRef.current = false
      void voiceRef.current.start({ quiet: true })
    }
    window.addEventListener(ASK_AI_PROPOSAL_PENDING_EVENT, onPending)
    return () => window.removeEventListener(ASK_AI_PROPOSAL_PENDING_EVENT, onPending)
  }, [])
  // Stop took the focus with it: with a mouse, the caret goes back to the words (on a touch screen it raises the keyboard).
  const wasRecordingRef = useRef(false)
  useEffect(() => {
    if (wasRecordingRef.current && !voice.recording && document.activeElement === document.body && canFocusTypingOnOpen()) textareaRef.current?.focus()
    wasRecordingRef.current = voice.recording
  }, [voice.recording])
  // While dictating, keep the newest words in view as the input grows.
  useEffect(() => {
    const el = textareaRef.current
    if (voice.recording && el) el.scrollTop = el.scrollHeight
  }, [value, voice.recording])
  const submit = async () => {
    // A second press while the last words are still being written must not send the message twice.
    if (submittingRef.current) return
    const spoken = voice.recording
    submittingRef.current = true
    const typed = (spoken ? await voice.stop() : value).trim()
    const prompt = quotes.length ? formatAskAIQuotes(quotes, typed).trim() : typed
    // An uploaded image may go without words.
    if ((!prompt && !hasReadyImage) || disabled || running || imagesBlock || isOverAskAILimit(prompt)) {
      // Dictation's last words land in the box, so a message it took past the limit stays there with the note.
      if (spoken && isOverAskAILimit(prompt)) onChange(typed)
      submittingRef.current = false
      return
    }
    sentByVoiceRef.current = spoken
    // The input is empty on screen before the next press counts, or that press would send the same words again.
    let images: AskAISentImage[] = []
    flushSync(() => {
      onChange("")
      setQuotes([])
      images = attachments.takeReady()
    })
    submittingRef.current = false
    // No wave for a message (Josue, 23 Dec: "deposit 50 USD into earn" waved before anything ran). The wave plays when
    // an action is sent: its card's send button plays it (ActionMainButton `hold`), also when a typed "yes" presses it.
    void (images.length ? onSend(prompt, images) : onSend(prompt))
  }
  const attachDisabled = disabled
  // One thin line while reading a chat (Josue, 23 Dec, as the Claude app does): it opens up on a tap, on typing, on
  // dictation and with a file in it, and goes back once it is empty and left.
  const [focused, setFocused] = useState(false)
  // The mic's error label is long in some languages: the box opens to its two rows, so it never covers the placeholder.
  const thin =
    compact && !focused && !value && quotes.length === 0 && attachments.drafts.length === 0 && !voice.recording && !voice.error && !tooLong && !dragging
  // Once open the box stays open: it was going back to the line, with its words beside the buttons, each time the mic
  // stopped (Josue, 24 Dec). It closes when the message is sent or cleared, or when it is left empty.
  const [opened, setOpened] = useState(false)
  const hadWordsRef = useRef(false)
  const mustOpen = quotes.length > 0 || attachments.drafts.length > 0 || voice.recording || Boolean(voice.error)
  const line = pill && !thin && !opened && !mustOpen && !dragging
  useLayoutEffect(() => {
    const cleared = hadWordsRef.current && !value
    hadWordsRef.current = Boolean(value)
    if (mustOpen) return setOpened(true)
    if (cleared) return setOpened(false)
    // Words past one line open it before the browser paints them between the buttons.
    const el = textareaRef.current
    if (line && el && value && el.scrollHeight > ONE_LINE_PX) setOpened(true)
  }, [line, mustOpen, value])
  const focusComposer = (event: ReactMouseEvent<HTMLElement>) => {
    const target = event.target as HTMLElement
    // Keep send/stop/context controls clickable; everything else focuses typing.
    if (target.closest("button, a, textarea, input, [role='button']")) return
    if (disabled) return
    textareaRef.current?.focus()
  }
  return (
    <form
      className="relative flex w-full flex-col"
      aria-disabled={disabled}
      data-thin={thin || undefined}
      onFocusCapture={() => setFocused(true)}
      onBlurCapture={(event) => {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
        setFocused(false)
        if (!value && !mustOpen) setOpened(false)
      }}
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      {running ? (
        // A small dot on the input's top edge while Ask AI works, seen even with the thread scrolled up.
        <div
          aria-hidden
          data-testid="ask-ai-working"
          className="pointer-events-none absolute -top-3.5 left-1/2 z-10 -translate-x-1/2"
        >
          <span className="flex items-center gap-1 rounded-full border border-border bg-card px-2.5 py-2 shadow-sm">
            {[0, 1, 2].map((dot) => (
              <span
                key={dot}
                className="size-1.5 animate-pulse rounded-full bg-brand"
                style={{ animationDelay: `${dot * 180}ms` }}
              />
            ))}
          </span>
        </div>
      ) : null}
      <ElementComposer className="max-w-none">
        {/* While an answer is being written, a soft cyan light runs round the box (globals.css `.beam-border`). */}
        {/* Images can be dropped anywhere on the box. */}
        <ComposerBar
          className={`beam-border relative cursor-text bg-card focus-within:border-border ${thin || line ? "py-1.5" : ""}`}
          data-beam={running ? "on" : undefined}
          dragActive={dragging}
          onClick={focusComposer}
          onDragOver={(event) => {
            if (attachDisabled || !Array.from(event.dataTransfer.types).includes("Files")) return
            event.preventDefault()
            setDragging(true)
          }}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false)
          }}
          onDrop={(event) => {
            setDragging(false)
            const files = imageFilesFrom(event.dataTransfer)
            if (attachDisabled || files.length === 0) return
            event.preventDefault()
            attachments.add(files)
          }}
        >
          {quotes.length ? (
            <ul className="flex flex-col gap-1.5 px-1 pb-1 pt-0.5 text-[14px] leading-5" data-testid="ask-ai-quote-tray">
              {quotes.map((quote, index) => (
                <li key={`${index}-${quote.slice(0, 24)}`} className="relative rounded-xl bg-muted py-2 ps-2.5 pe-9">
                  <AskAIQuoteBlock text={quote} clamp />
                  <button
                    type="button"
                    aria-label={t("Remove quote")}
                    title={t("Remove quote")}
                    onClick={() => setQuotes((current) => current.filter((_, at) => at !== index))}
                    className="absolute end-2 top-2 inline-flex size-5 items-center justify-center rounded-full bg-foreground/75 text-background transition hover:bg-foreground"
                  >
                    <X className="size-3" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          <AskAIImageTray attachments={attachments} />
          <textarea
            ref={textareaRef}
            data-ask-ai-composer
            value={value}
            onChange={(event) => {
              // Typing wins over dictation: the mic stops and the typed text stays (a typed "yes" was being
              // replaced by the words still being heard).
              if (voice.recording) voice.takeOver()
              onChange(event.currentTarget.value)
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault()
                void submit()
              }
            }}
            onPaste={(event) => {
              // A pasted screenshot joins the message; pasted text pastes as usual.
              const files = imageFilesFrom(event.clipboardData)
              if (files.length === 0 || attachDisabled) return
              event.preventDefault()
              attachments.add(files)
            }}
            aria-label={t("Ask Avana a question")}
            placeholder={
              disabled
                ? resetLine(t, resetsAt)
                : attachments.drafts.some((draft) => draft.kind === "file")
                  ? t("Ask about your file…")
                  : attachments.drafts.length
                  ? t("Ask about your image…")
                  : thin
                    ? t("Ask Avana a question")
                    : t("Ask Avana")
            }
            rows={1}
            disabled={disabled}
            enterKeyHint="send"
            // Textarea fills the card; bottom padding clears the overlaid toolbar so
            // nearly the whole composer is a real typing hit-target (not just one row).
            className={
              thin
                ? "h-9 min-h-9 w-full resize-none overflow-hidden whitespace-nowrap bg-transparent py-1.5 ps-11 pe-24 text-base leading-6 outline-none placeholder:text-muted-foreground/60"
                : line
                  ? "max-h-48 min-h-9 w-full resize-none [field-sizing:content] bg-transparent py-1.5 ps-11 pe-24 text-base leading-6 outline-none placeholder:text-muted-foreground/60"
                  : "max-h-48 min-h-[5.25rem] w-full resize-none [field-sizing:content] bg-transparent px-2.5 pb-11 pt-1 text-base leading-6 outline-none placeholder:text-muted-foreground/60"
            }
          />
          <ComposerToolbar
            className={`pointer-events-none absolute inset-x-2.5 ${thin ? "top-1/2 -translate-y-1/2" : line ? "bottom-1.5" : "bottom-2.5"}`}
          >
            <div className="pointer-events-auto">
              <AskAIAttachButton disabled={attachDisabled} onFiles={attachments.add} />
            </div>
            {voice.recording ? (
              <div className="pointer-events-auto flex min-w-0 flex-1 items-center gap-1.5" data-testid="ask-ai-voice-bar">
                <AskAIVoiceBar voice={voice} />
                <button
                  type="submit"
                  aria-label={t("Send message")}
                  className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-brand text-white transition hover:opacity-90"
                >
                  <ArrowUp className="size-[18px]" />
                </button>
              </div>
            ) : (
              <ComposerActions className="pointer-events-auto ms-auto">
                {/* The context meter lives in the right panel's Environment (B1z15). */}
                <PublishContextUsage usage={usage} />
                {running ? (
                  <button
                    type="button"
                    aria-label={t("Stop generating")}
                    onClick={() => void onCancel()}
                    className="inline-flex size-9 items-center justify-center rounded-full bg-foreground text-background transition hover:bg-foreground/90"
                  >
                    <Square className="size-3 fill-current" />
                  </button>
                ) : (
                  <>
                  {voice.supported ? <AskAIVoiceButton disabled={disabled} voice={voice} /> : null}
                  <button
                    type="submit"
                    aria-label={t("Send message")}
                    disabled={disabled || (!value.trim() && !hasReadyImage && quotes.length === 0) || imagesBlock || tooLong}
                    className="inline-flex size-9 items-center justify-center rounded-full bg-brand text-white transition hover:opacity-90 disabled:cursor-not-allowed disabled:bg-foreground/15 disabled:text-foreground/40"
                  >
                    <ArrowUp className="size-[18px]" />
                  </button>
                  </>
                )}
              </ComposerActions>
            )}
          </ComposerToolbar>
        </ComposerBar>
      </ElementComposer>
      {tooLong ? (
        <p role="status" className="mt-1.5 px-3 text-right text-xs tabular-nums text-danger" data-testid="ask-ai-too-long">
          {`${value.trim().length.toLocaleString("en-US")} / ${ASK_AI_CONFIG.maxInputCharacters.toLocaleString("en-US")} · ${t(
            "Up to {count} characters",
          ).replace("{count}", ASK_AI_CONFIG.maxInputCharacters.toLocaleString("en-US"))}`}
        </p>
      ) : null}
      {footer}
    </form>
  )
}

/**
 * Under the input, as the Claude app shows its folder and model: where the chat runs and who asks on the left, the
 * model that writes the answers and the day's messages left on the right (Josue, 23 Dec: the model name matters).
 */
export function AskAIStatusRow({
  model,
  messagesRemaining,
  className,
}: {
  model: string | null
  messagesRemaining: number | null
  className?: string
}) {
  const { t } = useTranslation()
  const mode = useNetworkMode()
  const address = useContext(AvanaIdentityContext)?.walletAddress ?? null
  const network = mode ? (networkModeFor(mode).shortLabel ?? networkModeFor(mode).label) : null
  const who = address && /^0x[0-9a-fA-F]{40}$/.test(address) ? `${address.slice(0, 6)}…${address.slice(-4)}` : t("Guest")
  return (
    <div
      className={cn("mt-2 flex items-center justify-between gap-3 px-3 text-[12px] leading-4 text-muted-foreground", className)}
      data-testid="ask-ai-status-row"
    >
      <span className="min-w-0 truncate">{[network ? t(network) : null, who].filter(Boolean).join(" · ")}</span>
      <span className="shrink-0 tabular-nums">
        {[model, messagesRemaining != null ? t("{count} left").replace("{count}", String(messagesRemaining)) : null]
          .filter(Boolean)
          .join(" · ")}
      </span>
    </div>
  )
}

export function AskAIThread({
  threadsOpen,
  onToggleThreads,
  panelOpen = true,
  onTogglePanel,
  onNewThread: _onNewThread,
  onRenameThread,
  onArchiveThread,
  chatActions,
  projectId,
  projects,
  onMoveThread,
  onNewProject,
  threadId,
  usage,
  messagesRemaining = null,
  quotaResetsAt = null,
  canLoadMoreMessages,
  onLoadMoreMessages,
  queue,
  runningPrompt,
  messages,
  onRetry,
  onRetryStopped,
  onSend,
  onCancelRunning,
  onCancelQueued,
  loading = false,
  displayName = null,
  guest = false,
  title = null,
  model = null,
}: {
  /** The model that wrote the latest answer (its stored parts), else the configured one. */
  model?: string | null
  threadsOpen: boolean
  onToggleThreads: () => void
  /** The right panel (messages left, positions), from 1024px; its toggle sits at the header's right end. */
  panelOpen?: boolean
  onTogglePanel?: () => void
  /** Starts a fresh chat from the header (B1z15). */
  onNewThread?: () => void
  onRenameThread?: (threadId: string, title: string) => Promise<void>
  onArchiveThread?: (threadId: string) => Promise<void>
  /** Pin, Share, Copy link and Delete, for the title's menu. */
  chatActions?: AskAIChatActions
  /** The project the open chat sits in, and the ones it can move to. */
  projectId?: string
  projects?: ReadonlyArray<{ projectId: string; name: string }>
  onMoveThread?: (threadId: string, projectId: string | null) => Promise<void>
  onNewProject?: (chat: AskAIChatRef) => void
  threadId: string | null
  usage?: AskAIUsage
  messagesRemaining?: number | null
  /** When the day's messages come back (askAI.quota `resetsAt`). */
  quotaResetsAt?: number | null
  canLoadMoreMessages: boolean
  onLoadMoreMessages: () => void
  queue: readonly { id: string; prompt: string }[]
  runningPrompt?: string
  messages: readonly ThreadMessage[]
  onRetry: () => void | Promise<void>
  /** Asks a stopped answer's question again (the latest answer only). */
  onRetryStopped?: () => void | Promise<void>
  onSend: (prompt: string, images?: AskAISentImage[]) => void | Promise<void>
  onCancelRunning: () => void | Promise<void>
  onCancelQueued: (turnId: string) => void | Promise<void>
  loading?: boolean
  /** Onboarding `preferences.name` when signed in; guests pass null. */
  displayName?: string | null
  /** No wallet connected: the greeting leaves out the name. */
  guest?: boolean
  /** The open chat's subject; none for a new chat. Tapping it opens the chat history. */
  title?: string | null
}) {
  const { t } = useTranslation()
  const isEmpty = messages.length === 0
  // An opened chat keeps its skeleton until its answers can be drawn; a new chat fetches that code once the page rests.
  const textReady = useAskAIMarkdownReady()
  const opening = loading ? isEmpty : !textReady && messages.some((message) => message.role === "assistant" && message.status?.type === "complete")
  useEffect(() => {
    if (threadId) return void preloadAskAIMarkdown()
    const timer = setTimeout(() => void preloadAskAIMarkdown(), 3_000)
    return () => clearTimeout(timer)
  }, [threadId])
  // A new chat's welcome: the greeting, the starters on a phone, the one-line input.
  const welcome = isEmpty && !loading
  // Words typed while the page loaded are already in the box (ask-ai-early-text).
  const [draft, setDraft] = useState(readAskAIEarlyText)
  useEffect(() => takenAskAIEarlyText(), [])
  const [hoveredPrompt, setHoveredPrompt] = useState<string | null>(null)
  const composerValue = hoveredPrompt ?? draft
  // The position panel's rows and suggestions put their question in the composer, unsent.
  useEffect(() => {
    const onCompose = (event: Event) => {
      const prompt = (event as CustomEvent<string>).detail
      if (typeof prompt !== "string") return
      setHoveredPrompt(null)
      setDraft(prompt)
      // A chip fills the box; on a phone the keyboard waits for a tap on it (typing-focus.ts).
      if (canFocusTypingOnOpen()) requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>("main textarea")?.focus())
    }
    window.addEventListener(ASK_AI_COMPOSE_EVENT, onCompose)
    return () => window.removeEventListener(ASK_AI_COMPOSE_EVENT, onCompose)
  }, [])
  // One greeting per new chat: the loading view's own (askAIGreetingPick), then another each time a new chat opens.
  // The clock is read with it; only the display name, when it arrives from Convex, joins the same words.
  const [greetingAt, setGreetingAt] = useState(() => ({ pick: askAIGreetingPick(), now: new Date() }))
  const [greetedEmpty, setGreetedEmpty] = useState(isEmpty)
  if (greetedEmpty !== isEmpty) {
    setGreetedEmpty(isEmpty)
    if (isEmpty) setGreetingAt({ pick: nextAskAIGreetingPick(greetingAt.pick), now: new Date() })
  }
  // Leaving Ask AI: the next visit greets afresh.
  useEffect(() => () => forgetAskAIGreetingPick(), [])
  const greeting = useMemo(
    () => formatAskAIGreeting(displayName, greetingAt.now, { guest, t, pick: greetingAt.pick }),
    [displayName, greetingAt, guest, t],
  )
  const scrollSignature = (() => {
    const last = messages.at(-1)
    const content = last?.content
      .map((part) => (part.type === "text" ? `${part.type}:${part.text.length}` : part.type))
      .join(",")
    const status = last && "status" in last ? last.status?.type : ""
    return `${messages.length}:${last?.id ?? ""}:${status ?? ""}:${content ?? ""}`
  })()
  const viewportRef = useRef<HTMLDivElement>(null)
  const stickToBottomRef = useRef(true)
  const [showScrollToLatest, setShowScrollToLatest] = useState(false)
  // Phones: "Previous message" while an answer is read from its middle (F24, the Claude app's pill).
  const [showPreviousMessage, setShowPreviousMessage] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [draftTitle, setDraftTitle] = useState("")

  const scrollToLatest = useCallback((smooth = false) => {
    const viewport = viewportRef.current
    if (!viewport) return
    if (smooth && typeof viewport.scrollTo === "function")
      viewport.scrollTo({ top: viewport.scrollHeight, behavior: "smooth" })
    else viewport.scrollTop = viewport.scrollHeight
    stickToBottomRef.current = true
    setShowScrollToLatest(false)
    setShowPreviousMessage(false)
  }, [])

  // Up to the question above the view; a second tap goes to the one before it.
  const scrollToPreviousMessage = () => {
    const viewport = viewportRef.current
    if (!viewport) return
    const top = previousAskAIQuestionTop(askAIQuestionTops(viewport), viewport.scrollTop)
    if (top === null) return
    stickToBottomRef.current = false
    if (typeof viewport.scrollTo === "function") viewport.scrollTo({ top, behavior: "smooth" })
    else viewport.scrollTop = top
  }

  // Sending always brings the thread back to the bottom: an action card that scrolled itself into view had left the
  // thread unstuck, and the next answer arrived below the fold (23 Dec).
  const send = (prompt: string, images?: AskAISentImage[]) => {
    stickToBottomRef.current = true
    setShowScrollToLatest(false)
    return images ? onSend(prompt, images) : onSend(prompt)
  }

  useLayoutEffect(() => {
    if (!stickToBottomRef.current) return
    const frame = requestAnimationFrame(() => scrollToLatest(false))
    return () => cancelAnimationFrame(frame)
  }, [scrollSignature, runningPrompt, queue.length, scrollToLatest])

  // A card that grows after its answer landed (form → review → receipt) keeps the thread at the bottom, so its
  // buttons never end up under the composer. So does a thread that shrinks: a phone's keyboard coming up.
  const contentRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const content = contentRef.current
    const viewport = viewportRef.current
    if (!content || typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(() => {
      if (stickToBottomRef.current) scrollToLatest(false)
    })
    observer.observe(content)
    if (viewport) observer.observe(viewport)
    return () => observer.disconnect()
  }, [scrollToLatest])

  return (
    <section className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-background">
      <div className="flex h-12 shrink-0 items-center gap-2 px-3 sm:px-4">
        <button
          type="button"
          aria-label={threadsOpen ? t("Hide sidebar") : t("Open sidebar")}
          title={threadsOpen ? t("Hide sidebar") : t("Open sidebar")}
          onClick={onToggleThreads}
          // The list closed, from 768px its toggle is the rail's (ask-ai-rail): one button, where the icons are.
          className={cn(
            "inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
            !threadsOpen && "md:hidden",
          )}
        >
          <AskAISidebarGlyph />
        </button>
        {/* S41: one thin row: the title, its "…" menu beside it; no New or filter on the right. */}
        <div className="flex min-w-0 flex-1 items-center gap-1">
          {title && threadId && renaming ? (
            <form
              className="min-w-0 flex-1"
              onSubmit={(event) => {
                event.preventDefault()
                const next = draftTitle.trim()
                setRenaming(false)
                if (next && next !== title) void onRenameThread?.(threadId, next)
              }}
            >
              <input
                autoFocus
                aria-label={t("Rename {title}").replace("{title}", title)}
                value={draftTitle}
                maxLength={80}
                onChange={(event) => setDraftTitle(event.target.value)}
                onBlur={() => setRenaming(false)}
                className="h-7 w-full max-w-[28rem] rounded-md border border-border bg-background px-2 text-[14px] outline-none focus:ring-2 focus:ring-ring"
              />
            </form>
          ) : title ? (
            <button
              type="button"
              onClick={onToggleThreads}
              title={title}
              className="min-w-0 truncate text-left text-[14px] leading-6 text-foreground hover:text-foreground/80"
            >
              {title}
            </button>
          ) : null}
          {title && threadId && !renaming && (onRenameThread || onArchiveThread) ? (
            <AskAIChatMenu
              chat={{ threadId, title, ...(projectId ? { projectId } : {}) }}
              actions={chatActions}
              projects={projects}
              onRename={
                onRenameThread
                  ? () => {
                      setDraftTitle(title)
                      setRenaming(true)
                    }
                  : undefined
              }
              onArchive={onArchiveThread ? () => void onArchiveThread(threadId) : undefined}
              onMove={onMoveThread ? (next) => void onMoveThread(threadId, next).catch(() => {}) : undefined}
              onNewProject={onNewProject ? () => onNewProject({ threadId, title }) : undefined}
            >
              <button
                type="button"
                aria-label={t("Chat options")}
                className="tap-area relative inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                data-testid="ask-ai-title-menu"
              >
                <MoreHorizontal className="size-4" />
              </button>
            </AskAIChatMenu>
          ) : null}
          {/* Check-ins: opened from the sidebar's Check-ins row; its menu anchors here without a visible button. */}
          <AskAISettingsMenu hiddenTrigger />
        </div>
        {/* Not on a phone, where it took the title's room (Josue, 24 Dec 2026). */}
        <AskAIPositionChip className="ml-auto hidden shrink-0 md:inline-flex lg:hidden" />
        {onTogglePanel ? (
          <button
            type="button"
            aria-label={panelOpen ? t("Hide panel") : t("Show panel")}
            title={panelOpen ? t("Hide panel") : t("Show panel")}
            aria-pressed={panelOpen}
            onClick={onTogglePanel}
            data-testid="ask-ai-panel-toggle"
            className="ml-auto inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground max-lg:hidden"
          >
            {/* The left toggle's icon, mirrored: the bar on the right. */}
            <span aria-hidden className="relative block h-4 w-[18px] rounded-[3px] border border-current">
              <span className="absolute bottom-0 right-[5px] top-0 border-l border-current" />
            </span>
          </button>
        ) : null}
      </div>

      <ThreadPrimitive.Root className="relative flex min-h-0 flex-1 flex-col [--thread-max-width:48rem]">
        {welcome ? null : (
          <>
            {/* Phones: the thread fades and blurs as it goes under the top row, as in the Claude app. */}
            <div
              aria-hidden
              data-testid="ask-ai-top-blur"
              className="pointer-events-none absolute inset-x-0 top-0 z-10 h-6 bg-gradient-to-b from-background to-transparent backdrop-blur-[2px] [mask-image:linear-gradient(to_bottom,black,transparent)] md:hidden"
            />
            {showPreviousMessage ? (
              <button
                type="button"
                onClick={scrollToPreviousMessage}
                data-testid="ask-ai-previous-message"
                className="absolute left-1/2 top-2 z-20 inline-flex h-9 -translate-x-1/2 items-center gap-1.5 whitespace-nowrap rounded-full border border-border/60 bg-popover/85 px-3.5 text-[13px] text-popover-foreground shadow-md backdrop-blur-md transition hover:bg-popover md:hidden"
              >
                <ArrowUp className="size-4" aria-hidden />
                {t("Previous message")}
              </button>
            ) : null}
          </>
        )}
        <div
          ref={viewportRef}
          onScroll={(event) => {
            const viewport = event.currentTarget
            const atBottom = isAskAIThreadAtBottom(viewport.scrollHeight, viewport.scrollTop, viewport.clientHeight)
            stickToBottomRef.current = atBottom
            setShowScrollToLatest(!atBottom)
            setShowPreviousMessage(
              !atBottom &&
                previousAskAIQuestionTop(askAIQuestionTops(viewport), viewport.scrollTop) !== null &&
                !askAITableUnderPill(viewport),
            )
          }}
          className="relative flex flex-1 flex-col overflow-x-auto overflow-y-auto"
        >
          <div
            ref={contentRef}
            // A new chat (Josue, 23 Dec, as ChatGPT's): on a phone the greeting sits in the middle of the room above
            // three starters and the input at the bottom; from 768px the greeting and the input sit together in the
            // middle of the page (its bottom padding matches the top row's 48px, so the pair centres on the page).
            className={cn("mx-auto flex w-full max-w-[48rem] flex-1 flex-col px-4", welcome ? "md:pb-12" : "pt-4")}
          >
            {opening ? (
              <AskAIThreadSkeleton />
            ) : welcome ? (
              <>
                <div aria-hidden className="hidden flex-1 md:block" />
                <div className={ASK_AI_WELCOME_CLASS} data-testid="ask-ai-welcome">
                  <h1 className={ASK_AI_GREETING_CLASS}>{greeting}</h1>
                </div>
                {messagesRemaining === 0 ? null : <AskAIStarterRows className="md:hidden" onPick={(prompt) => void send(prompt)} />}
              </>
            ) : (
              <>
                <AskAIQuoteButton />
                <div className="mb-14 flex flex-col gap-y-8 empty:hidden">
                  {canLoadMoreMessages ? (
                    <button
                      type="button"
                      onClick={onLoadMoreMessages}
                      className="mx-auto rounded-md px-3 py-1.5 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
                    >
                      {t("Load earlier messages")}
                    </button>
                  ) : null}
                  {messages.map((message, index) =>
                    message.role === "user" ? (
                      // A box-less mark, so "Previous message" finds each question (ask-ai-phone-scroll).
                      <div key={message.id} data-ask-ai-question="" className="contents">
                        <DirectUserMessage message={message} />
                      </div>
                    ) : message.role === "assistant" ? (
                      <DirectAssistantMessage
                        key={messageRenderKey(message)}
                        message={message}
                        threadId={threadId}
                        onRetry={onRetry}
                        onRetryStopped={message === messages.at(-1) && !runningPrompt ? onRetryStopped : undefined}
                        latest={message === messages.at(-1)}
                        thinkingSince={messages[index - 1]?.createdAt?.getTime()}
                        onFollowUp={
                          message === messages.at(-1) && !runningPrompt && messagesRemaining !== 0
                            ? (prompt) => void send(prompt)
                            : undefined
                        }
                      />
                    ) : null,
                  )}
                </div>
              </>
            )}

            <div
              className={cn(
                "flex flex-col gap-4 overflow-visible bg-background pb-4",
                welcome ? "md:pb-0" : "sticky bottom-0 mt-auto rounded-t-3xl md:pb-6",
              )}
            >
              {/* Phones: the last lines fade out above the input rather than end on its edge. */}
              {welcome ? null : (
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-x-0 -top-6 h-6 bg-gradient-to-t from-background to-transparent md:hidden"
                />
              )}
              {showScrollToLatest ? (
                <button
                  type="button"
                  aria-label={t("Scroll to latest")}
                  onClick={() => scrollToLatest(true)}
                  data-testid="ask-ai-scroll-to-latest"
                  // Phones: the Claude app's round ↓ on a soft blurred fill; from 768px the small chevron, as before.
                  className="absolute -top-14 left-1/2 z-10 inline-flex size-10 -translate-x-1/2 items-center justify-center rounded-full border border-border/60 bg-popover/85 text-popover-foreground shadow-md backdrop-blur-md transition hover:bg-popover md:-top-12 md:size-9 md:border-border md:bg-card md:text-muted-foreground md:backdrop-blur-none md:hover:bg-card md:hover:text-foreground"
                >
                  <ArrowDown className="size-5 md:hidden" aria-hidden />
                  <ChevronDown className="hidden size-4 md:block" aria-hidden />
                </button>
              ) : null}
              {runningPrompt && queue.length ? (
                <MessageQueue
                  running={runningPrompt}
                  queued={queue.map((turn) => ({ id: turn.id, text: turn.prompt }))}
                  onCancel={(turnId) => void onCancelQueued(turnId)}
                  className="mx-auto max-w-full"
                />
              ) : null}
              {messagesRemaining !== null ? <QuotaNudge remaining={messagesRemaining} resetsAt={quotaResetsAt} /> : null}
              {messagesRemaining === 0 ? null : (
              <Composer
                usage={usage}
                disabled={messagesRemaining === 0}
                running={Boolean(runningPrompt)}
                value={composerValue}
                onChange={(next) => {
                  setHoveredPrompt(null)
                  setDraft(next)
                }}
                onSend={send}
                onCancel={onCancelRunning}
                resetsAt={quotaResetsAt}
                compact={!isEmpty}
                pill={welcome}
                footer={
                  <AskAIStatusRow
                    model={model ?? ASK_AI_CONFIG.defaultModel}
                    messagesRemaining={messagesRemaining}
                    // From 768px a new chat's status row hangs under the input, so the greeting and the input centre.
                    className={welcome ? "md:absolute md:inset-x-0 md:top-full" : undefined}
                  />
                }
              />
              )}
            </div>
            {welcome ? <div aria-hidden className="hidden flex-1 md:block" /> : null}
          </div>
        </div>
      </ThreadPrimitive.Root>
    </section>
  )
}

/** Hands the thread's token use to the right panel's Environment. */
function PublishContextUsage({ usage }: { usage: { inputTokens: number; outputTokens: number } | null | undefined }) {
  const input = usage?.inputTokens
  const output = usage?.outputTokens
  useEffect(() => {
    publishAskAIContextUsage(
      input != null && output != null ? { input, output, total: ASK_AI_CONFIG.contextWindowTokens } : null,
    )
  }, [input, output])
  return null
}
