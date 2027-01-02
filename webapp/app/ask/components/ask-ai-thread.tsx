"use client"

export { ASK_AI_SUGGESTIONS, askAISuggestionsFor } from "./ask-ai-suggestions"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { canFocusTypingOnOpen } from "@/app/lib/ui/typing-focus"
import { AskAIPlanChecklist, AskAIToolActivity, SEARCHING_WEB, type AskAIPlanStep, type AskAIToolStep } from "./ask-ai-tool-activity"
import { AskAIReasoningRow, type AskAIReasoning } from "./ask-ai-reasoning"
import { AskAIAnswerContext, type AskAICitedSource } from "./ask-ai-answer-blocks"
import { AskAIAnswerChartCard } from "./ask-ai-answer-chart"
import type { AskAIAnswerChart } from "../answer-charts"
import { ASK_AI_ACTION_BUTTON_CLASS, AskAIReadAloudButton } from "./ask-ai-read-aloud"
import {
  addAskAIMention,
  AskAIMentionChips,
  AskAIMentionPicker,
  matchMentions,
  mentionPieces,
  mentionQueryAt,
  shownMentions,
  useMentionCandidates,
  type AskAIMention,
} from "./ask-ai-mentions"
import { AskAIImageViewer, useImageViewer } from "./ask-ai-image-viewer"
import { publishAskAIContextUsage } from "./ask-ai-environment-store"
import { AskAIActionProposal, type AskAIProposal } from "./ask-ai-action-proposal"
import { AskAIVoiceBar, AskAIVoiceButton, useVoiceInput, voiceErrorLabel } from "./ask-ai-voice"
import { ASK_AI_COMPOSE_EVENT, AskAIPositionChip, AskAISettingsMenu } from "./ask-ai-side-panel"
export { AskAISpeedSwitch } from "./ask-ai-speed-switch"
import { type ThreadMessage, ThreadPrimitive } from "@assistant-ui/react"
import { useMutation } from "convex/react"
import Link from "next/link"
import { ArrowDown, ArrowUp, Check, Copy, FileText, MoreHorizontal, Square, ThumbsDown, ThumbsUp, X } from "lucide-react"
import { AskAIChatMenu, type AskAIChatActions, type AskAIChatRef } from "./ask-ai-chat-menu"
import { splitAskAIFollowUp } from "../follow-up"
import { AskAIListedTokensContext, useListedTokens } from "../listed-tokens"
import { Fragment, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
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
import {
  Composer as ElementComposer,
  ComposerActions,
  ComposerBar,
  ComposerToolbar,
} from "@/components/elements/composer"
import { ThinkingIndicator } from "@/components/elements/thinking-indicator"
import { AskAIThreadSkeleton } from "./ask-ai-skeleton"
import { readAskAIEarlyText, resumeAskAIEarlyInput, takenAskAIEarlyText } from "./ask-ai-early-text"
import {
  ASK_AI_COLUMN_CLASS,
  ASK_AI_COMPOSER_LINE_PAD,
  ASK_AI_COMPOSER_SURFACE,
  ASK_AI_GREETING_CLASS,
  ASK_AI_PLACEHOLDER_CLASS,
  ASK_AI_WELCOME_CLASS,
} from "./ask-ai-frame"
import { AskAIRevealedWords, insertedRange, REVEAL_MS, type RevealedRange } from "./ask-ai-revealed-words"
import { askAITextLang } from "./ask-ai-text-lang"
import { AskAIWorkingMark } from "./ask-ai-working-mark"
import { MessageQueue } from "@/components/elements/message-queue"
import { RetrievalChunks, type RetrievalChunk } from "@/components/elements/retrieval-chunks"
import { Sources, type Source } from "@/components/elements/sources"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { withPickedCurrency } from "./ask-ai-money"
import { LazyAskAIInlineText, LazyAskAIMarkdown, LazyAskAiRunCards, useAskAIInlineTextReady, preloadAskAIMarkdown, useAskAIMarkdownReady } from "./ask-ai-lazy"
import { settleMarkdown, useRevealedText } from "./ask-ai-reveal"
import { AskAIAaveChart } from "./ask-ai-aave-chart"
import { isPriceChartWidget, LazyAskAIPriceChart } from "./ask-ai-price-chart-lazy"
import type { AaveApyVisual } from "@/convex/lib/askAI/aaveMcp"
import { sanitizeAskAISources } from "@/convex/lib/askAI/sources"
import { api } from "@/convex/_generated/api"
import type { AskAIUsage } from "@/convex/lib/askAI/chatProtocol"
import { formatAskAIMessageTimestamp } from "@/app/lib/ask-ai/message-timestamp"
import { askAIGreetingPick, formatAskAIGreeting, nextAskAIGreetingPick } from "@/app/lib/ask-ai/greeting"
import { cn } from "@/lib/utils"
import { AskAIStarterRows } from "./ask-ai-starter-rows"
import { ASK_AI_ANSWER_ATTR, ASK_AI_QUOTE_EVENT, AskAIQuoteBlock, AskAIQuoteButton, formatAskAIQuotes, splitAskAIQuotes } from "./ask-ai-quote"
import { ASK_AI_CHAT_LIST_ID, AskAISidebarGlyph } from "./ask-ai-rail"
import { WRITTEN_TABLE, cardMayTakeTable } from "./ask-ai-markdown-table"
import { AskAIEnter, askAIPartKeys } from "./ask-ai-enter"
import { AskCardIcons, marketIcons } from "./ask-ai-card"
import { AskAIFinancialResultCard, type AskAIFinancialResult } from "./ask-ai-financial-result-card"
import type { AskAiRun } from "@/convex/lib/askAI/modeRun"
import {
  ASK_AI_QUESTION_GAP,
  askAIQuestionTops,
  askAITableUnderPill,
  isAskAIThreadAtBottom,
  previousAskAIQuestionTop,
} from "./ask-ai-phone-scroll"


/** Answers marked helpful on this device: the pressed thumb's first paint on a reload, until the server's feedback (the same on every device) is read. */
const HELPFUL_KEY = "avana.ask-ai.helpful"
function readHelpful(): string[] {
  try {
    const ids: unknown = JSON.parse(window.localStorage.getItem(HELPFUL_KEY) ?? "[]")
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : []
  } catch {
    return []
  }
}
function wasMarkedHelpful(messageId: string): boolean {
  return typeof window !== "undefined" && readHelpful().includes(messageId)
}
function rememberHelpful(messageId: string, helpful: boolean) {
  try {
    const rest = readHelpful().filter((id) => id !== messageId)
    window.localStorage.setItem(HELPFUL_KEY, JSON.stringify(helpful ? [...rest, messageId].slice(-200) : rest))
  } catch {
    // Storage off: the thumb stays pressed until the page reloads.
  }
}


// User-facing error copy, keyed by the ConvexError `code` thrown server-side. Never surface raw error text (it can leak function paths / request ids).
export const ASK_AI_ERROR_COPY: Record<string, string> = {
  ASK_AI_GENERATION_FAILED: "Avana couldn't finish this answer. Please try again.",
  ASK_AI_ATTACHMENT_FAILED: "We couldn't read that attachment. Remove it and try again.",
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

// Normalizes an unknown thrown value into a user-safe { code, message }.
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

export function resolveAskAIErrorDetail(rawError: unknown): string {
  if (rawError && typeof rawError === "object") {
    const err = rawError as { code?: unknown; message?: unknown }
    if (typeof err.message === "string" && err.message.trim()) return err.message
    if (typeof err.code === "string" && ASK_AI_ERROR_COPY[err.code]) return ASK_AI_ERROR_COPY[err.code]
  }
  return FALLBACK_ASK_AI_ERROR
}

const WORKING_IT_OUT = { label: "Working it out…", orb: "solving" } as const
const STILL_THINKING = { label: "Still thinking…", orb: "composing" } as const

function ThinkingIndicatorLive({ label = "Thinking…", since }: { label?: string; since?: number }) {
  const { t } = useTranslation()
  const [start] = useState(() => (since !== undefined && since <= Date.now() ? since : Date.now()))
  const [seconds, setSeconds] = useState(() => Math.max(0, Math.round((Date.now() - start) / 1000)))
  useEffect(() => {
    const timer = setInterval(() => setSeconds(Math.max(0, Math.round((Date.now() - start) / 1000))), 1000)
    return () => clearInterval(timer)
  }, [start])
  const stage = label !== "Thinking…" ? null : seconds >= 9 ? STILL_THINKING : seconds >= 4 ? WORKING_IT_OUT : null
  return (
    <ThinkingIndicator
      label={stage ? t(stage.label) : t(label)}
      orb={stage?.orb ?? "working"}
      mark={<AskAIWorkingMark />}
      className="py-3"
    />
  )
}

/** A question's time: on hover or focus with a mouse; on a touch screen when the question is tapped (`shown`). */
const USER_TIME_CLASS = "opacity-0 transition-opacity duration-150 group-hover/msg:opacity-100 group-focus-within/msg:opacity-100"

function DirectMessageTimestamp({
  createdAt,
  align = "left",
  shown = false,
}: {
  createdAt?: Date
  align?: "left" | "right" | "inline"
  shown?: boolean
}) {
  if (!(createdAt instanceof Date) || Number.isNaN(createdAt.getTime())) return null
  return (
    <time
      dateTime={createdAt.toISOString()}
      className={cn(
        "px-2 py-1.5 text-xs leading-none text-muted-foreground",
        align === "right"
          ? cn("pointer-events-none absolute end-0 top-full whitespace-nowrap", USER_TIME_CLASS, shown && "opacity-100")
          : align === "left"
            ? "self-start"
            : "self-center",
      )}
    >
      {formatAskAIMessageTimestamp(createdAt)}
    </time>
  )
}

export function userMessageImages(message: ThreadMessage): string[] {
  const images = (message.metadata?.custom as { images?: unknown } | undefined)?.images
  return Array.isArray(images) ? images.filter((url): url is string => typeof url === "string" && url.length > 0) : []
}

export type AskAIFileChip = { url: string; name: string }

export function userMessageFiles(message: ThreadMessage): AskAIFileChip[] {
  const files = (message.metadata?.custom as { files?: unknown } | undefined)?.files
  if (!Array.isArray(files)) return []
  return files.flatMap((file) => {
    const { url, name } = (file && typeof file === "object" ? file : {}) as { url?: unknown; name?: unknown }
    return typeof url === "string" && url.length > 0 ? [{ url, name: typeof name === "string" && name ? name : "File" }] : []
  })
}

/** A question taller than this (about nine lines) folds, with a fade and "Show more". */
const USER_CLAMP_PX = 216
/** The input at one line of text (24 px and its padding), with a little room for zoom. */
const ONE_LINE_PX = 44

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
        dir="auto"
        lang={askAITextLang(text)}
        data-testid="ask-ai-user-text"
      >
        {mentionPieces(text).map((piece, index) =>
          piece.mention ? (
            <span key={index} className="rounded-md bg-background/70 px-1 font-medium" data-testid="ask-ai-user-mention">
              {piece.text}
            </span>
          ) : (
            piece.text
          ),
        )}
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

/** The person's message: its images first, a row of rounded thumbnails on the right that wraps, then a light purple bubble with no border, its quotes first (muted, behind a rule) and then the words, a long one folded under "Show more". */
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
  const [timeShown, setTimeShown] = useState(false)
  return (
    <div
      className="group/msg relative mx-auto flex w-full max-w-[var(--thread-max-width)] flex-col items-end gap-2 px-2 text-[15px] leading-[25px] tracking-normal md:px-0"
      data-time-shown={timeShown || undefined}
      onPointerUp={(event) => {
        if (event.pointerType === "touch") setTimeShown((shown) => !shown)
      }}
    >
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
          className="flex max-w-[85%] flex-col gap-2 rounded-[22px] bg-brand-soft px-4 py-2.5 text-base leading-6 text-foreground md:max-w-[70%] dark:bg-brand/15"
          data-testid="ask-ai-user-bubble"
        >
          {quotes.map((quote, index) => (
            <AskAIQuoteBlock key={index} text={quote} />
          ))}
          {body ? <UserBubbleText text={body} /> : null}
        </div>
      ) : null}
      <DirectMessageTimestamp createdAt={message.createdAt} align="right" shown={timeShown} />
    </div>
  )
}

function SourcesPart({ sources }: { sources: Source[] }) {
  const [open, setOpen] = useState(false)
  return <Sources sources={sanitizeAskAISources(sources)} open={open} onOpenChange={setOpen} className="max-w-none" />
}

function StreamingText({
  text,
  streaming,
  revealKey,
  onPlayingChange,
}: {
  text: string
  streaming: boolean
  revealKey?: string
  onPlayingChange?: (playing: boolean) => void
}) {
  const [visible, playing] = useRevealedText(text, streaming, revealKey)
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
  revealKey,
  onPlayingChange,
  onPick,
}: {
  part: ThreadMessage["content"][number]
  streaming?: boolean
  live?: boolean
  revealKey?: string
  onPlayingChange?: (playing: boolean) => void
  onPick?: (choice: string) => void
}) {
  if (part.type === "text")
    return <StreamingText text={part.text} streaming={Boolean(streaming)} revealKey={revealKey} onPlayingChange={onPlayingChange} />
  if (part.type !== "data") return null
  if (part.name === "reasoning") return <AskAIReasoningRow reasoning={part.data as AskAIReasoning} streaming={Boolean(streaming)} />
  if (part.name === "plan") return <AskAIPlanChecklist steps={part.data as AskAIPlanStep[]} streaming={Boolean(streaming)} />
  if (part.name === "answer-chart") return <AskAIAnswerChartCard chart={part.data as AskAIAnswerChart} />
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
  if (part.name === "action-proposal") {
    const proposal = part.data as AskAIProposal
    return (
      <>
        <AskAIActionProposal proposal={proposal} live={live} />
        {/* The first choice is the one the card holds; its own picker has the rest past these three. */}
        {onPick && proposal.choices && proposal.choices.length > 1 ? <Choices choices={proposal.choices.slice(1, 4)} onPick={onPick} /> : null}
      </>
    )
  }
  if (part.name === "sources") return <SourcesPart sources={part.data as Source[]} />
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

function Choices({ choices, onPick }: { choices: string[]; onPick: (choice: string) => void }) {
  return (
    <div className="-mt-2 flex flex-wrap gap-2" data-testid="ask-ai-choices">
      {choices.map((choice) => (
        <button
          key={choice}
          type="button"
          onClick={() => onPick(choice)}
          className="inline-flex h-9 max-w-full items-center gap-2 rounded-full border border-border pe-3 ps-2 text-[13px] font-medium text-foreground transition-colors hover:bg-hover"
        >
          <span className="flex shrink-0 scale-75 empty:hidden">
            <AskCardIcons symbols={marketIcons(choice)} hug />
          </span>
          <span className="truncate">{choice}</span>
        </button>
      ))}
    </div>
  )
}

function isRenderableAssistantPart(part: ThreadMessage["content"][number]) {
  if (part.type === "text") return part.text.trim().length > 0
  if (part.type !== "data") return false
  return ["reasoning", "plan", "tool-activity", "financial-result", "action-proposal", "mode-run", "chart", "answer-chart", "aave-apy", "price-chart", "sources", "retrieval"].includes(part.name)
}

function waitsInLine(message: ThreadMessage): boolean {
  return (message.metadata?.custom as { waiting?: unknown } | undefined)?.waiting === true
}

function messageRenderKey(message: ThreadMessage): string {
  const renderKey = (message.metadata?.custom as { renderKey?: unknown } | undefined)?.renderKey
  return typeof renderKey === "string" && renderKey ? renderKey : message.id
}

/** An answer stopped with Stop: a quiet "You stopped" line, and Resume to go on with the same answer from its last word. */
export function AskAIStoppedNote({ onResume }: { onResume?: () => void | Promise<void> }) {
  const { t } = useTranslation()
  return (
    <div role="status" data-testid="ask-ai-stopped-note" className="flex items-center gap-3 text-[14px] leading-5 text-muted-foreground">
      <span>{t("You stopped")}</span>
      {onResume ? (
        <button
          type="button"
          onClick={() => void onResume()}
          className="inline-flex h-8 items-center rounded-full border border-border px-3 text-[13px] font-medium text-foreground transition-colors hover:bg-hover"
        >
          {t("Resume")}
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
  onResumeStopped,
  latest = false,
  afterQuestion = false,
  thinkingSince,
  onFollowUp,
}: {
  message: ThreadMessage
  threadId: string | null
  /** Straight under a question: 52 px below its bubble (the list's 24 px and this 28). */
  afterQuestion?: boolean
  onRetry: () => void | Promise<void>
  /** Resume under the chat's last answer, when it was stopped with Stop. */
  onResumeStopped?: () => void | Promise<void>
  onFollowUp?: (prompt: string) => void
  latest?: boolean
  thinkingSince?: number
}) {
  const { t } = useTranslation()
  const [mountedAt] = useState(() => Date.now())
  const live = latest && message.createdAt instanceof Date && mountedAt - message.createdAt.getTime() < LIVE_CARD_MS
  const submitFeedback = useMutation(api.askAI.submitFeedback)
  const [copied, setCopied] = useState(false)
  // The thumb pressed: this tab's click first, else the server's stored feedback (the same on any device), else this
  // device's note while the saved parts are still being read.
  const stored = (message.metadata?.custom as { feedback?: "helpful" | "reported" | null } | undefined)?.feedback
  const [helpfulClick, setHelpfulClick] = useState<boolean | null>(null)
  const [markedHere] = useState(() => wasMarkedHelpful(message.id))
  const helpful = helpfulClick ?? (stored !== undefined ? stored === "helpful" : markedHere)
  // This tab's thumbs-down (helpfulClick false) or the server's stored one.
  const reported = helpfulClick === false || (helpfulClick !== true && stored === "reported")
  useEffect(() => {
    if (stored !== undefined) rememberHelpful(message.id, stored === "helpful")
  }, [message.id, stored])
  const [playing, setPlaying] = useState(() => message.status?.type === "running")
  const copyResetRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => void (copyResetRef.current && clearTimeout(copyResetRef.current)), [])
  const lastTextIndex = message.content.findLastIndex((part) => part.type === "text")
  const lastText = message.content[lastTextIndex]
  const split = lastText?.type === "text" ? splitAskAIFollowUp(lastText.text) : null
  const followUp = split?.followUp ?? null
  const inlineReady = useAskAIInlineTextReady()
  const currency = useCurrency()
  const content =
    split && lastText?.type === "text" && split.text !== lastText.text
      ? message.content.map((part, index) => (index === lastTextIndex ? { ...lastText, text: split.text } : part))
      : message.content
  const responseText = content
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("\n")
  // Copied and read in the browser as the screen shows it: amounts in the picked currency.
  const copiedText = withPickedCurrency(responseText, currency)
  const status = "status" in message ? message.status : undefined
  const complete = status?.type === "complete"
  const failed = status?.type === "incomplete"
  const stopped = status?.type === "incomplete" && status.reason === "cancelled"
  const errorValue = failed && status && "error" in status ? status.error : undefined
  // Ask AI's bot guard paused this session: a calm note with the time it ends, no Retry.
  const pausedUntil = askAIPausedUntil(errorValue)
  const persisted = !message.id.endsWith("-assistant")
  const tableReplaced = content.some(
    (part) => part.type === "data" && part.name === "financial-result" && (part.data as { replacesTable?: boolean }).replacesTable,
  )
  const unsaved = status?.type === "running" || (message.metadata?.custom as { saving?: boolean } | undefined)?.saving === true
  // A table fills in row by row as it is written (ask-ai-reveal.ts settleMarkdown draws its whole rows). One a card
  // may take the place of once the answer is saved (its rows lead with markets, or it lists proposals) waits until
  // then, so it is never drawn and then swapped for the card.
  const dropTable = tableReplaced
    ? () => ""
    : unsaved
      ? (block: string) => (cardMayTakeTable(block, (name) => marketIcons(name).length > 0) ? "" : block)
      : null
  // Cards arrive gently only in a reply this page saw written; history shows as it is.
  const [entering] = useState(unsaved)
  const renderableContent = (
    dropTable
      ? content.map((part) => {
          if (part.type !== "text") return part
          const text = part.text.replace(WRITTEN_TABLE, dropTable)
          return text === part.text ? part : { ...part, text: text.trim() }
        })
      : content
  ).filter(isRenderableAssistantPart)
  // Cards and tables under the reply wait for its words to reach them.
  const textAt = renderableContent.findLastIndex((part) => part.type === "text")
  const shownContent = playing && textAt >= 0 ? renderableContent.slice(0, textAt + 1) : renderableContent
  const partKeys = askAIPartKeys(shownContent)
  // Only a plan so far: the live indicator stays under it until the first step or word.
  const planOnly =
    status?.type === "running" && renderableContent.length > 0 && renderableContent.every((part) => part.type === "data" && part.name === "plan")
  const citedSources = useMemo(
    () =>
      content.flatMap((part) =>
        part.type === "data" && part.name === "sources" ? (sanitizeAskAISources(part.data as unknown[]) as AskAICitedSource[]) : [],
      ),
    [content],
  )
  const answerContext = useMemo(() => ({ sources: citedSources, ...(onFollowUp ? { onPick: onFollowUp } : {}) }), [citedSources, onFollowUp])
  const listedTokens = useListedTokens()
  return (
    <div
      className={cn("group/msg px-2 text-[14.5px] leading-6 tracking-normal text-foreground md:px-0", afterQuestion && "mt-7")}
      {...{ [ASK_AI_ANSWER_ATTR]: "" }}
    >
      <AskAIAnswerContext.Provider value={answerContext}>
      <AskAIListedTokensContext.Provider value={listedTokens}>
      <div className="flex flex-col gap-4" aria-live="polite" aria-atomic="false">
        {renderableContent.length === 0 && !failed ? (
          // Keep the live indicator for all of them so the chat never shows a blank turn.
          <ThinkingIndicatorLive since={thinkingSince} label={waitsInLine(message) ? "One moment." : (message.metadata?.custom as { searchingWeb?: unknown } | undefined)?.searchingWeb === true ? SEARCHING_WEB : undefined} />
        ) : (
          shownContent.map((part, index) => {
            const drawn = (
              <DirectAssistantPart
                part={part}
                streaming={message.status?.type === "running"}
                live={live}
                onPick={onFollowUp}
                revealKey={`${messageRenderKey(message)}:${partKeys[index]}`}
                onPlayingChange={part.type === "text" ? setPlaying : undefined}
              />
            )
            if (part.type === "text") return <Fragment key={partKeys[index]}>{drawn}</Fragment>
            return (
              <AskAIEnter key={partKeys[index]} live={entering} order={index > textAt ? index - textAt - 1 : 0}>
                {drawn}
              </AskAIEnter>
            )
          })
        )}
        {planOnly ? <ThinkingIndicatorLive since={thinkingSince} /> : null}
        {failed && pausedUntil !== null ? (
          <AskAIPausedNote until={pausedUntil} />
        ) : stopped ? (
          <AskAIStoppedNote onResume={onResumeStopped} />
        ) : failed ? (
          <ErrorState
            title={t("The response stopped")}
            detail={t(resolveAskAIErrorDetail(errorValue))}
            retrying={false}
            onRetry={persisted ? undefined : () => void onRetry()}
          />
        ) : null}
        {complete && persisted && !playing && responseText.trim() ? (
          <div className="-mt-2 flex flex-col items-start gap-2">
            {/* Always in view under every answer; one this page saw written fades in as it finishes. */}
            <div
              className={cn(
                "-ms-1.5 flex items-center gap-0 text-[#8f8f8f] dark:text-[#a3a3a3]",
                entering && "fade-in animate-in duration-300 motion-reduce:animate-none",
              )}
              data-testid="ask-ai-message-actions"
            >
              {/* The icons stay while the report form is open: the thumb that opened it closes it again. */}
              <button
                type="button"
                aria-label={t("Copy answer")}
                onClick={() => {
                  // As the app's other Copy buttons: a browser that refuses the clipboard (NotAllowedError, an unfocused tab) leaves the icon as it was, never an uncaught error.
                  void navigator.clipboard
                    ?.writeText(copiedText)
                    .then(() => {
                      setCopied(true)
                      if (copyResetRef.current) clearTimeout(copyResetRef.current)
                      copyResetRef.current = setTimeout(() => setCopied(false), 2000)
                    })
                    .catch(() => {})
                }}
                className={ASK_AI_ACTION_BUTTON_CLASS}
              >
                {copied ? <Check className="size-5" /> : <Copy className="size-5" />}
              </button>
              <AskAIReadAloudButton threadId={threadId} messageId={message.id} text={copiedText} />
              <button
                type="button"
                aria-label={t("Mark answer as helpful")}
                aria-pressed={helpful}
                disabled={!threadId}
                onClick={() => {
                  if (!threadId || helpful) return
                  setHelpfulClick(true)
                  rememberHelpful(message.id, true)
                  submitFeedback({ threadId, messageId: message.id, categories: ["Helpful"] }).catch(() => {
                    setHelpfulClick(null)
                    rememberHelpful(message.id, stored === "helpful")
                  })
                }}
                className={cn(
                  ASK_AI_ACTION_BUTTON_CLASS,
                  "disabled:opacity-50",
                  helpful && "text-foreground",
                )}
              >
                <ThumbsUp className={cn("size-5", helpful && "fill-current")} />
              </button>
              <button
                type="button"
                aria-label={t("Report a problem with this answer")}
                aria-pressed={reported}
                disabled={!threadId}
                // One click sends the report: no form. The team gets it as it gets the support form's requests.
                onClick={() => {
                  if (!threadId || reported) return
                  setHelpfulClick(false)
                  rememberHelpful(message.id, false)
                  submitFeedback({ threadId, messageId: message.id, categories: ["Not helpful"] }).catch(() => {
                    setHelpfulClick(null)
                    rememberHelpful(message.id, stored === "helpful")
                  })
                }}
                className={cn(
                  ASK_AI_ACTION_BUTTON_CLASS,
                  "disabled:opacity-50",
                  reported && "text-foreground",
                )}
              >
                <ThumbsDown className={cn("size-5", reported && "fill-current")} />
              </button>
              <DirectMessageTimestamp createdAt={message.createdAt} align="inline" />
            </div>
            {followUp && onFollowUp ? (
              <button
                type="button"
                onClick={() => onFollowUp(followUp)}
                data-testid="ask-ai-follow-up"
                className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border/60 bg-card px-3.5 py-1.5 text-left text-[14px] leading-5 text-foreground transition-colors hover:bg-muted"
              >
                <ArrowUp className="size-4 shrink-0 rotate-45 text-muted-foreground" aria-hidden />
                <span className="truncate">
                  {/* Its words as written until the part that draws icons and amounts has loaded. */}
                  {inlineReady ? null : followUp}
                  <LazyAskAIInlineText text={followUp} />
                </span>
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
      </AskAIListedTokensContext.Provider>
      </AskAIAnswerContext.Provider>
    </div>
  )
}

function resetLine(t: (key: string) => string, resetsAt: number | null | undefined): string {
  return resetsAt != null && Number.isFinite(resetsAt)
    ? t("Messages reset at {time}").replace("{time}", formatDate(new Date(resetsAt), { hour: "numeric", minute: "2-digit" }))
    : t("Your messages reset tomorrow")
}

// Warm, in-voice quota nudge above the composer: a gentle heads-up as messages run low, and, once they're used up, the one card in place of the composer (the greyed-out box beside it said the same thing twice).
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
  compact?: boolean
  pill?: boolean
  footer?: ReactNode
  disabled?: boolean
  running: boolean
  value: string
  onChange: (value: string) => void
  onSend: (prompt: string, images?: AskAISentImage[]) => void | Promise<void>
  onCancel: () => void | Promise<void>
  resetsAt?: number | null
}) {
  const { t } = useTranslation()
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => resumeAskAIEarlyInput(textareaRef.current), [])
  const attachments = useAskAIImageAttachments()
  const [dragging, setDragging] = useState(false)
  const imagesBlock = attachments.busy || attachments.failed
  const hasReadyImage = attachments.drafts.some((draft) => draft.status === "ready")
  // No length limit a person meets (the 2,000 cap went).
  const tooLong = isOverAskAILimit(value)
  const submittingRef = useRef(false)
  const voice = useVoiceInput({ value, onChange, inputRef: textareaRef })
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
  const wasRecordingRef = useRef(false)
  useEffect(() => {
    if (wasRecordingRef.current && !voice.recording && document.activeElement === document.body && canFocusTypingOnOpen()) textareaRef.current?.focus()
    wasRecordingRef.current = voice.recording
  }, [voice.recording])
  useEffect(() => {
    const el = textareaRef.current
    if (voice.recording && el && el.selectionEnd >= el.value.length) el.scrollTop = el.scrollHeight
  }, [value, voice.recording])
  const submit = async () => {
    // A second press while the last words are still being written must not send the message twice.
    if (submittingRef.current) return
    const spoken = voice.recording
    submittingRef.current = true
    const typed = (spoken ? await voice.stop({ now: true }) : value).trim()
    const prompt = quotes.length ? formatAskAIQuotes(quotes, typed).trim() : typed
    if ((!prompt && !hasReadyImage) || disabled || running || imagesBlock || isOverAskAILimit(prompt)) {
      // Dictation's last words land in the box, so a message it took past the limit stays there with the note.
      if (spoken && isOverAskAILimit(prompt)) onChange(typed)
      submittingRef.current = false
      return
    }
    voice.sent()
    let images: AskAISentImage[] = []
    flushSync(() => {
      onChange("")
      setQuotes([])
      images = attachments.takeReady()
    })
    submittingRef.current = false
    void (images.length ? onSend(prompt, images) : onSend(prompt))
  }
  const attachDisabled = disabled
  const [focused, setFocused] = useState(false)
  // A mic error never opens the box: on one line it is the crossed mic alone, its words in the empty input.
  const thin =
    compact && !focused && !value && quotes.length === 0 && attachments.drafts.length === 0 && !voice.recording && !tooLong && !dragging
  const [opened, setOpened] = useState(false)
  const hadWordsRef = useRef(false)
  const micWasOpenRef = useRef(false)
  const mustOpen = quotes.length > 0 || attachments.drafts.length > 0 || voice.recording
  // Focus alone never changes the box's height: a focused empty box in a chat stays one line, as on the welcome, and
  // opens to its two rows only once the words wrap.
  const line = (pill || compact) && !thin && !opened && !mustOpen && !dragging
  useLayoutEffect(() => {
    const cleared = hadWordsRef.current && !value
    hadWordsRef.current = Boolean(value)
    // The mic held the box open: at the stop it goes back to the size its words need, measured on the next pass.
    const micClosed = micWasOpenRef.current && !voice.recording
    micWasOpenRef.current = voice.recording
    if (mustOpen) return setOpened(true)
    if (cleared || micClosed) return setOpened(false)
    const el = textareaRef.current
    if (line && el && value && el.scrollHeight > ONE_LINE_PX) setOpened(true)
  }, [line, mustOpen, value, voice.recording])
  // "@" opens a picker of the person's positions, the network's markets and tokens; a pick becomes a chip under the box.
  const [mentionAt, setMentionAt] = useState<{ start: number; query: string } | null>(null)
  const [mentionActive, setMentionActive] = useState(0)
  const mentionCandidates = useMentionCandidates(mentionAt !== null)
  const mentionOptions = mentionAt ? shownMentions(matchMentions(mentionCandidates, mentionAt.query)) : []
  const readMention = (el: HTMLTextAreaElement) => {
    const at = el.selectionStart === el.selectionEnd ? mentionQueryAt(el.value, el.selectionEnd) : null
    setMentionAt(at)
    if (at?.query !== mentionAt?.query) setMentionActive(0)
  }
  const pickMention = (mention: AskAIMention) => {
    const el = textareaRef.current
    if (!mentionAt || !el) return
    const caret = el.selectionEnd
    // Written as "@name", the way its chip under the input and the sent question show it.
    const words = `@${mention.label} `
    onChange(value.slice(0, mentionAt.start) + words + value.slice(caret))
    addAskAIMention(mention)
    setMentionAt(null)
    requestAnimationFrame(() => {
      const at = mentionAt.start + words.length
      el.focus()
      el.setSelectionRange(at, at)
    })
  }
  // Dictated words stay out of sight while the mic listens and come in at the stop, faint and purple, then black.
  const valueNow = useRef(value)
  valueNow.current = value
  const dictatedFrom = useRef<string | null>(null)
  const [reveal, setReveal] = useState<RevealedRange | null>(null)
  useLayoutEffect(() => {
    if (voice.recording) {
      dictatedFrom.current ??= valueNow.current
      return
    }
    const before = dictatedFrom.current
    dictatedFrom.current = null
    if (before === null) return
    const after = valueNow.current
    const range = insertedRange(before, after)
    const el = textareaRef.current
    // The box is back: the keyboard goes on after the words.
    if (el && (document.activeElement === document.body || el.form?.contains(document.activeElement))) {
      el.focus({ preventScroll: true })
      const at = range ? range.to : after.length
      el.setSelectionRange(at, at)
    }
    if (!range || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return
    setReveal({ text: after, ...range })
  }, [voice.recording])
  useEffect(() => {
    if (!reveal) return
    const timer = window.setTimeout(() => setReveal(null), REVEAL_MS)
    return () => window.clearTimeout(timer)
  }, [reveal])
  const shownReveal = reveal && reveal.text === value ? reveal : null
  const focusComposer = (event: ReactMouseEvent<HTMLElement>) => {
    const target = event.target as HTMLElement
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
      {mentionAt ? <AskAIMentionPicker options={mentionOptions} active={mentionActive} onPick={pickMention} onHover={setMentionActive} /> : null}
      <ElementComposer className="max-w-none">
        {/* Images can be dropped anywhere on the box. */}
        <ComposerBar
          className={`relative cursor-text ${ASK_AI_COMPOSER_SURFACE} ${thin || line ? ASK_AI_COMPOSER_LINE_PAD : ""}`}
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
          {/* While the mic listens the box is the one row of ✕, wave and stop: its words come in at the stop. */}
          {/* A flex column, so the input sits in it as a block: no line gap under it to push the buttons off its middle. */}
          <div className={cn("relative flex flex-col", voice.recording ? "hidden" : !thin && !line && "mb-11")} lang={askAITextLang(value)}>
          <textarea
            ref={textareaRef}
            data-ask-ai-composer
            value={value}
            onChange={(event) => {
              onChange(event.currentTarget.value)
              readMention(event.currentTarget)
            }}
            onSelect={(event) => {
              if (mentionAt) readMention(event.currentTarget)
            }}
            onKeyDown={(event) => {
              if (mentionAt && mentionOptions.length && ["ArrowDown", "ArrowUp", "Enter", "Tab"].includes(event.key)) {
                event.preventDefault()
                if (event.key === "ArrowDown") setMentionActive((mentionActive + 1) % mentionOptions.length)
                else if (event.key === "ArrowUp") setMentionActive((mentionActive - 1 + mentionOptions.length) % mentionOptions.length)
                else pickMention(mentionOptions[Math.min(mentionActive, mentionOptions.length - 1)]!)
                return
              }
              if (mentionAt && event.key === "Escape") {
                event.preventDefault()
                setMentionAt(null)
                return
              }
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault()
                void submit()
              }
            }}
            onPaste={(event) => {
              const files = imageFilesFrom(event.clipboardData)
              if (files.length === 0 || attachDisabled) return
              event.preventDefault()
              attachments.add(files)
            }}
            aria-label={t("Ask Avana a question")}
            aria-autocomplete="list"
            // An Arabic or Hebrew question is typed right to left, whatever the app's language.
            dir="auto"
            onBlur={() => setMentionAt(null)}
            placeholder={
              disabled
                ? resetLine(t, resetsAt)
                : attachments.drafts.some((draft) => draft.kind === "file")
                  ? t("Ask about your file…")
                  : attachments.drafts.length
                  ? t("Ask about your image…")
                  : // On the one-line box the mic's error label stands in the empty input, beside the crossed mic.
                    ((thin || line) && voiceErrorLabel(t, voice.error)) || t("Ask Avana")
            }
            rows={1}
            disabled={disabled}
            enterKeyHint="send"
            // The button room follows the page's direction, as the buttons do, not the box's own (an empty box is left to right).
            className={
              thin
                ? cn(
                    "h-9 min-h-9 w-full resize-none overflow-hidden whitespace-nowrap bg-transparent py-1.5 pl-11 pr-24 text-base rtl:pl-24 rtl:pr-11 leading-6 outline-none",
                    ASK_AI_PLACEHOLDER_CLASS,
                  )
                : line
                  ? cn(
                      "max-h-48 min-h-9 w-full resize-none [field-sizing:content] bg-transparent py-1.5 pl-11 pr-24 text-base rtl:pl-24 rtl:pr-11 leading-6 outline-none",
                      ASK_AI_PLACEHOLDER_CLASS,
                      shownReveal && "text-transparent [caret-color:hsl(var(--foreground))]",
                    )
                  : // The button row's room is below the box (its wrapper's margin), not padding inside it: long text scrolls within and stops above the +, mic and send.
                    cn(
                      "max-h-[9.25rem] min-h-10 w-full resize-none [field-sizing:content] bg-transparent px-2.5 pt-1 text-base leading-6 outline-none",
                      ASK_AI_PLACEHOLDER_CLASS,
                      shownReveal && "text-transparent [caret-color:hsl(var(--foreground))]",
                    )
            }
          />
          {shownReveal && !thin ? (
            <AskAIRevealedWords
              reveal={shownReveal}
              inputRef={textareaRef}
              onDone={() => setReveal(null)}
              className={line ? "py-1.5 pl-11 pr-24 text-base leading-6 rtl:pl-24 rtl:pr-11" : "px-2.5 pt-1 text-base leading-6"}
            />
          ) : null}
          </div>
          <ComposerToolbar
            className={
              voice.recording
                ? "relative"
                : `pointer-events-none absolute inset-x-2.5 ${thin ? "top-1/2 -translate-y-1/2" : line ? "bottom-[7px]" : "bottom-2.5"}`
            }
          >
            {voice.recording ? null : (
              <div className="pointer-events-auto">
                <AskAIAttachButton disabled={attachDisabled} onFiles={attachments.add} />
              </div>
            )}
            {voice.recording ? (
              <div className="pointer-events-auto flex min-w-0 flex-1 items-center gap-1.5" data-testid="ask-ai-voice-bar">
                <AskAIVoiceBar voice={voice} />
                <button
                  type="submit"
                  aria-label={t("Send message")}
                  disabled={voice.finishing}
                  className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-brand text-white transition hover:opacity-90 disabled:opacity-40"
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
                    className="inline-flex size-9 items-center justify-center rounded-full bg-brand text-white transition hover:opacity-90"
                  >
                    <Square className="size-3 fill-current" />
                  </button>
                ) : (
                  <>
                  {voice.supported ? <AskAIVoiceButton disabled={disabled} voice={voice} iconOnly={thin || line} /> : null}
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
      className={cn("mt-2 flex flex-wrap items-center gap-x-2 gap-y-1.5 px-3 text-[12px] leading-4 text-muted-foreground", className)}
      data-testid="ask-ai-status-row"
    >
      <span className="min-w-0 shrink truncate">{[network ? t(network) : null, who].filter(Boolean).join(" · ")}</span>
      {/* A phone gives the chips a line of their own above the row, so neither they nor the wallet are cut. */}
      <AskAIMentionChips className="min-w-0 shrink max-sm:order-first max-sm:basis-full" />
      <span className="ms-auto flex shrink-0 items-center gap-2 ps-1 tabular-nums">
        <span>
          {[model, messagesRemaining != null ? t("{count} left").replace("{count}", String(messagesRemaining)) : null]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </span>
    </div>
  )
}

/** Set by a send, taken by the next thread to mount: a first question moves to its new chat's page before its answer. */
let askAIPendingHold = false
function takeAskAIPendingHold() {
  const held = askAIPendingHold
  askAIPendingHold = false
  return held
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
  onResumeStopped,
  onSend,
  onCancelRunning,
  onCancelQueued,
  loading = false,
  displayName = null,
  guest = false,
  returning = false,
  title = null,
  model = null,
}: {
  model?: string | null
  threadsOpen: boolean
  onToggleThreads: () => void
  panelOpen?: boolean
  onTogglePanel?: () => void
  onNewThread?: () => void
  onRenameThread?: (threadId: string, title: string) => Promise<void>
  onArchiveThread?: (threadId: string) => Promise<void>
  chatActions?: AskAIChatActions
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
  /** Resume under the chat's last answer, when it was stopped with Stop. */
  onResumeStopped?: () => void | Promise<void>
  onSend: (prompt: string, images?: AskAISentImage[]) => void | Promise<void>
  onCancelRunning: () => void | Promise<void>
  onCancelQueued: (turnId: string) => void | Promise<void>
  loading?: boolean
  /** Onboarding `preferences.name` when signed in; guests pass null. */
  displayName?: string | null
  guest?: boolean
  /** Has past chats: only then may the greeting welcome the person back. */
  returning?: boolean
  title?: string | null
}) {
  const { t } = useTranslation()
  const isEmpty = messages.length === 0
  const textReady = useAskAIMarkdownReady()
  const opening = loading ? isEmpty : !textReady && messages.some((message) => message.role === "assistant" && message.status?.type === "complete")
  useEffect(() => {
    if (threadId) return void preloadAskAIMarkdown()
    const timer = setTimeout(() => void preloadAskAIMarkdown(), 3_000)
    return () => clearTimeout(timer)
  }, [threadId])
  const welcome = isEmpty && !loading
  const [draft, setDraft] = useState(readAskAIEarlyText)
  useEffect(() => takenAskAIEarlyText(), [])
  const [hoveredPrompt, setHoveredPrompt] = useState<string | null>(null)
  const composerValue = hoveredPrompt ?? draft
  useEffect(() => {
    const onCompose = (event: Event) => {
      const prompt = (event as CustomEvent<string>).detail
      if (typeof prompt !== "string") return
      setHoveredPrompt(null)
      setDraft(prompt)
      if (canFocusTypingOnOpen()) requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>("main textarea")?.focus())
    }
    window.addEventListener(ASK_AI_COMPOSE_EVENT, onCompose)
    return () => window.removeEventListener(ASK_AI_COMPOSE_EVENT, onCompose)
  }, [])
  const [greetingAt, setGreetingAt] = useState(() => ({ pick: askAIGreetingPick(), now: new Date() }))
  const [greetedEmpty, setGreetedEmpty] = useState(isEmpty)
  if (greetedEmpty !== isEmpty) {
    setGreetedEmpty(isEmpty)
    if (isEmpty) setGreetingAt({ pick: nextAskAIGreetingPick(greetingAt.pick), now: new Date() })
  }
  // One greeting for the page's whole visit: coming back from another page keeps it; only a new chat turns to another.
  const greeting = useMemo(
    () => formatAskAIGreeting(displayName, greetingAt.now, { guest, t, pick: greetingAt.pick, returning }),
    [displayName, greetingAt, guest, returning, t],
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

  // While a reply grows, the thread glides down to its end rather than jumping a line or a card at a time.
  const followRef = useRef<{ frame: number; top: number } | null>(null)
  const lastTopRef = useRef({ top: 0, height: 0 })
  const stopFollowing = useCallback(() => {
    if (followRef.current) cancelAnimationFrame(followRef.current.frame)
    followRef.current = null
  }, [])
  const followLatest = useCallback(() => {
    const viewport = viewportRef.current
    if (!viewport || followRef.current) return
    const gap = viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop
    if (gap <= 1) return
    if (gap > viewport.clientHeight * 0.75 || typeof requestAnimationFrame !== "function" || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)
      return scrollToLatest(false)
    const step = () => {
      const left = viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop
      if (!stickToBottomRef.current || left <= 1) {
        followRef.current = null
        return
      }
      viewport.scrollTop += Math.ceil(Math.max(2, left * 0.18))
      followRef.current = { frame: requestAnimationFrame(step), top: viewport.scrollTop }
    }
    followRef.current = { frame: requestAnimationFrame(step), top: viewport.scrollTop }
  }, [scrollToLatest])
  useEffect(() => stopFollowing, [stopFollowing])
  // A wheel or finger moving the thread up: the reader wants to stay where they are.
  const touchYRef = useRef<number | null>(null)
  const letGoOfEnd = () => {
    stopFollowing()
    // Nothing above to scroll to: the thread still follows what comes next.
    if ((viewportRef.current?.scrollTop ?? 0) > 0) stickToBottomRef.current = false
  }

  const scrollToPreviousMessage = () => {
    const viewport = viewportRef.current
    if (!viewport) return
    const top = previousAskAIQuestionTop(askAIQuestionTops(viewport), viewport.scrollTop)
    if (top === null) return
    stickToBottomRef.current = false
    if (typeof viewport.scrollTo === "function") viewport.scrollTo({ top, behavior: "smooth" })
    else viewport.scrollTop = top
  }

  // A question just sent glides up to the top of the view and its answer is written below it, in room kept under the
  // last turn; the thread then stays where it is while the answer grows, and the ↓ takes the reader to its end.
  const listRef = useRef<HTMLDivElement>(null)
  const composerBlockRef = useRef<HTMLDivElement>(null)
  // A first question opens its new chat's page, where this thread starts again: the hold it asked for waits for it there.
  const [heldAtMount] = useState(takeAskAIPendingHold)
  const pinRef = useRef<"off" | "pending" | "on">(heldAtMount ? "pending" : "off")
  const mountHoldRef = useRef(heldAtMount)
  const [room, setRoom] = useState(0)
  const lastQuestion = () => {
    const questions = listRef.current?.querySelectorAll<HTMLElement>("[data-ask-ai-question] > *")
    return questions?.[questions.length - 1] ?? null
  }
  const measureRoom = useCallback(() => {
    const viewport = viewportRef.current
    const list = listRef.current
    const question = lastQuestion()
    if (!viewport || !list || !question || pinRef.current === "off") return
    const used = list.getBoundingClientRect().bottom - question.getBoundingClientRect().top
    const composer = composerBlockRef.current?.offsetHeight ?? 0
    const next = Math.max(0, Math.round(viewport.clientHeight - composer - ASK_AI_QUESTION_GAP - used))
    setRoom((was) => (Math.abs(was - next) > 1 ? next : was))
  }, [])
  const questionToTop = useCallback(() => {
    const viewport = viewportRef.current
    const question = lastQuestion()
    if (!viewport || !question) return
    const top = question.getBoundingClientRect().top - viewport.getBoundingClientRect().top + viewport.scrollTop - ASK_AI_QUESTION_GAP
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    if (typeof viewport.scrollTo === "function") viewport.scrollTo({ top: Math.max(0, top), behavior: reduced ? "auto" : "smooth" })
    else viewport.scrollTop = Math.max(0, top)
  }, [])
  // Another chat opened drops the hold; a first question that creates its chat keeps it, so its answer is not followed either.
  const heldThreadRef = useRef(threadId)
  useEffect(() => {
    const was = heldThreadRef.current
    heldThreadRef.current = threadId
    if (!was || was === threadId || pinRef.current === "pending") return
    pinRef.current = "off"
    setRoom(0)
  }, [threadId])

  const send = (prompt: string, images?: AskAISentImage[]) => {
    stickToBottomRef.current = true
    pinRef.current = "pending"
    askAIPendingHold = true
    setShowScrollToLatest(false)
    return images ? onSend(prompt, images) : onSend(prompt)
  }

  // A new turn or chat lands at its end at once; the same reply growing glides there. A question just sent goes to the top instead.
  const turnSignature = `${messages.length}:${messages.at(-1)?.id ?? ""}:${runningPrompt ?? ""}:${queue.length}`
  const lastTurnRef = useRef(turnSignature)
  useLayoutEffect(() => {
    const newTurn = lastTurnRef.current !== turnSignature
    lastTurnRef.current = turnSignature
    if (pinRef.current === "pending" && (newTurn || mountHoldRef.current) && lastQuestion()) {
      pinRef.current = "on"
      mountHoldRef.current = false
      askAIPendingHold = false
      stopFollowing()
      measureRoom()
      // Not cancelled when the answer's first words re-run this effect: the room is in by the next frame and the glide must start.
      requestAnimationFrame(questionToTop)
      return
    }
    if (pinRef.current === "on") return measureRoom()
    if (!stickToBottomRef.current) return
    const frame = requestAnimationFrame(() => (newTurn ? scrollToLatest(false) : followLatest()))
    return () => cancelAnimationFrame(frame)
  }, [scrollSignature, turnSignature, scrollToLatest, followLatest, measureRoom, questionToTop, stopFollowing])

  // A card that grows after its answer landed (form → review → receipt) keeps the thread at the bottom, so its buttons never end up under the composer.
  const contentRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const content = contentRef.current
    const viewport = viewportRef.current
    if (!content || typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver((entries) => {
      if (pinRef.current === "on") return measureRoom()
      if (!stickToBottomRef.current) return
      if (entries.some((entry) => entry.target === viewport)) scrollToLatest(false)
      else followLatest()
    })
    observer.observe(content)
    if (viewport) observer.observe(viewport)
    return () => observer.disconnect()
  }, [scrollToLatest, followLatest, measureRoom])

  return (
    <section className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-background">
      <div className="flex h-12 shrink-0 items-center gap-2 px-3 sm:px-4">
        <button
          type="button"
          aria-label={threadsOpen ? t("Hide sidebar") : t("Open sidebar")}
          title={threadsOpen ? t("Hide sidebar") : t("Open sidebar")}
          aria-expanded={threadsOpen}
          aria-controls={ASK_AI_CHAT_LIST_ID}
          onClick={onToggleThreads}
          className={cn(
            "inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
            !threadsOpen && "md:hidden",
          )}
        >
          <AskAISidebarGlyph />
        </button>
        {/* One thin row: the title, its "…" menu beside it; no New or filter on the right. */}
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
              aria-expanded={threadsOpen}
              aria-controls={ASK_AI_CHAT_LIST_ID}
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
                // 40 px to a finger on a phone, drawn the same: the margin takes the extra room back.
                className="tap-area relative inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground max-md:-m-1.5 max-md:size-10"
                data-testid="ask-ai-title-menu"
              >
                <MoreHorizontal className="size-4" />
              </button>
            </AskAIChatMenu>
          ) : null}
          {/* Check-ins: opened from the sidebar's Check-ins row; its menu anchors here without a visible button. */}
          <AskAISettingsMenu hiddenTrigger />
        </div>
        {/* Not on a phone, where it took the title's room. */}
        <AskAIPositionChip className="ml-auto hidden shrink-0 md:inline-flex lg:hidden" />
        {onTogglePanel ? (
          <button
            type="button"
            aria-label={panelOpen ? t("Hide panel") : t("Show panel")}
            title={panelOpen ? t("Hide panel") : t("Show panel")}
            aria-expanded={panelOpen}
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
            {/* Phones: the thread fades and blurs as it goes under the top row. */}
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
          onWheel={(event) => {
            if (event.deltaY < 0) letGoOfEnd()
          }}
          onTouchStart={(event) => {
            stopFollowing()
            touchYRef.current = event.touches[0]?.clientY ?? null
          }}
          onTouchMove={(event) => {
            const y = event.touches[0]?.clientY
            if (touchYRef.current !== null && y !== undefined && y > touchYRef.current + 4) letGoOfEnd()
          }}
          onScroll={(event) => {
            const viewport = event.currentTarget
            // Up with the page the same height: the reader's own scroll, not the browser keeping its place as content changed.
            const movedUp = viewport.scrollTop < lastTopRef.current.top - 2 && viewport.scrollHeight === lastTopRef.current.height
            lastTopRef.current = { top: viewport.scrollTop, height: viewport.scrollHeight }
            // The thread's own glide to the end: the reader is still at the bottom.
            if (followRef.current && viewport.scrollTop >= followRef.current.top - 2) return
            const atBottom = isAskAIThreadAtBottom(viewport.scrollHeight, viewport.scrollTop, viewport.clientHeight)
            // Only scrolling up lets go of the end; new content landing below never does.
            if (movedUp) stopFollowing()
            if (atBottom) stickToBottomRef.current = true
            else if (movedUp) stickToBottomRef.current = false
            setShowScrollToLatest(pinRef.current === "on" ? !atBottom : !stickToBottomRef.current)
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
            className={cn(ASK_AI_COLUMN_CLASS, welcome ? "md:pb-12" : "pt-4")}
          >
            {opening ? (
              <AskAIThreadSkeleton />
            ) : welcome ? (
              <>
                <div aria-hidden className="hidden flex-1 md:block" />
                <div className={ASK_AI_WELCOME_CLASS} data-testid="ask-ai-welcome">
                  <h1 className={ASK_AI_GREETING_CLASS}>{greeting}</h1>
                </div>
                {messagesRemaining === 0 ? null : <AskAIStarterRows className="md:hidden" guest={guest} onPick={(prompt) => void send(prompt)} />}
              </>
            ) : (
              <>
                <AskAIQuoteButton />
                {/* Its own stacking layer: nothing in the chat (a token icon's raised overlap, a card's layer) draws over the input below. */}
                <div ref={listRef} className="isolate mb-14 flex flex-col gap-y-6 empty:hidden" data-testid="ask-ai-message-list">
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
                      <div key={message.id} data-ask-ai-question="" className="contents">
                        <DirectUserMessage message={message} />
                      </div>
                    ) : message.role === "assistant" ? (
                      <DirectAssistantMessage
                        key={messageRenderKey(message)}
                        message={message}
                        threadId={threadId}
                        onRetry={onRetry}
                        onResumeStopped={message === messages.at(-1) && !runningPrompt ? onResumeStopped : undefined}
                        latest={message === messages.at(-1)}
                        afterQuestion={messages[index - 1]?.role === "user"}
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
                {room > 0 ? <div aria-hidden data-testid="ask-ai-answer-room" className="shrink-0" style={{ height: room }} /> : null}
              </>
            )}

            <div
              ref={composerBlockRef}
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
                  // Phones: a round ↓ on a soft blurred fill. From 768px a flat 32 px circle with a thin edge, 24 px above the input.
                  className="absolute -top-14 left-1/2 z-10 inline-flex size-10 -translate-x-1/2 items-center justify-center rounded-full border border-border/60 bg-popover/85 text-popover-foreground shadow-md backdrop-blur-md transition hover:bg-popover md:size-8 md:border-black/10 md:bg-[#fcfcfc] md:text-foreground md:shadow-none md:backdrop-blur-none md:hover:bg-[#fcfcfc] md:dark:border-white/10 md:dark:bg-card md:dark:hover:bg-card"
                >
                  <ArrowDown className="size-5" aria-hidden />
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
