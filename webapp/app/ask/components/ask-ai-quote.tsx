"use client"

import { Quote } from "lucide-react"
import { useEffect, useState } from "react"
import { useTranslation } from "@/app/lib/i18n/use-translation"

/**
 * Quote-reply, as the Claude app does it (Josue, 23 Dec F22): select words in an answer, press Quote, and they go into
 * the input as a quote; the sent question shows them first, muted behind a rule, then the person's own words. A quote
 * travels in the message itself as markdown ("> …" lines), so the model reads it and a reload shows it the same.
 */
export const ASK_AI_QUOTE_EVENT = "avana:ask-ai-quote"

/** Marks an answer whose words can be quoted. */
export const ASK_AI_ANSWER_ATTR = "data-ask-ai-answer"

/** The question as sent: each quote as "> " lines, a blank line between, then the person's words. */
export function formatAskAIQuotes(quotes: readonly string[], body: string): string {
  const blocks = quotes
    .map((quote) => quote.trim())
    .filter(Boolean)
    .map((quote) =>
      quote
        .split(/\r?\n/)
        .map((line) => `> ${line}`.trimEnd())
        .join("\n"),
    )
  return blocks.length ? `${blocks.join("\n\n")}\n\n${body}` : body
}

/** A sent question split back into its quotes (its leading "> " blocks) and the person's words. */
export function splitAskAIQuotes(text: string): { quotes: string[]; body: string } {
  const lines = text.split(/\r?\n/)
  const quotes: string[] = []
  let current: string[] | null = null
  let index = 0
  for (; index < lines.length; index++) {
    const line = lines[index]!
    const quoted = /^>\s?(.*)$/.exec(line)
    if (quoted) {
      ;(current ??= []).push(quoted[1] ?? "")
      continue
    }
    if (line.trim() === "") {
      if (current) quotes.push(current.join("\n").trim())
      current = null
      continue
    }
    break
  }
  if (current) quotes.push(current.join("\n").trim())
  const kept = quotes.filter(Boolean)
  return kept.length ? { quotes: kept, body: lines.slice(index).join("\n").trim() } : { quotes: [], body: text }
}

/** The selected words, when the whole selection sits inside one answer. */
function answerSelection(): { text: string; rect: DOMRect } | null {
  const selection = typeof window === "undefined" ? null : window.getSelection()
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null
  const range = selection.getRangeAt(0)
  const container = range.commonAncestorContainer
  const element = container instanceof Element ? container : container.parentElement
  if (!element?.closest(`[${ASK_AI_ANSWER_ATTR}]`)) return null
  const text = selection.toString().trim()
  if (!text) return null
  const rect = range.getBoundingClientRect()
  return rect.width || rect.height ? { text, rect } : null
}

/** The small Quote button over a selection in an answer; one for the whole thread. */
export function AskAIQuoteButton() {
  const { t } = useTranslation()
  const [picked, setPicked] = useState<{ text: string; top: number; left: number } | null>(null)
  useEffect(() => {
    // Read at once, not on the next frame: a frame late, a scroll in between left the button where the words had been.
    const read = () => {
      const found = answerSelection()
      setPicked(
        found
          ? {
              text: found.text,
              // Over the selection, or under it when the selection reaches the top of the screen.
              top: found.rect.top > 56 ? found.rect.top - 44 : found.rect.bottom + 8,
              left: Math.min(Math.max(found.rect.left + found.rect.width / 2, 48), window.innerWidth - 48),
            }
          : null,
      )
    }
    const hide = () => setPicked(null)
    document.addEventListener("selectionchange", read)
    window.addEventListener("scroll", hide, true)
    window.addEventListener("resize", hide)
    return () => {
      document.removeEventListener("selectionchange", read)
      window.removeEventListener("scroll", hide, true)
      window.removeEventListener("resize", hide)
    }
  }, [])
  if (!picked) return null
  return (
    <button
      type="button"
      data-testid="ask-ai-quote-button"
      // Pressing must not drop the selection before the click reads it.
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => {
        window.dispatchEvent(new CustomEvent<string>(ASK_AI_QUOTE_EVENT, { detail: picked.text }))
        window.getSelection()?.removeAllRanges()
        setPicked(null)
      }}
      style={{ top: picked.top, left: picked.left }}
      className="fixed z-50 inline-flex h-9 -translate-x-1/2 items-center gap-1.5 rounded-full border border-border bg-card px-3.5 text-[14px] leading-5 text-foreground shadow-md transition-colors hover:bg-muted"
    >
      <Quote className="size-3.5 text-muted-foreground" aria-hidden />
      {t("Quote")}
    </button>
  )
}

/** A quote as the bubble and the input show it: muted words behind a thin rule. */
export function AskAIQuoteBlock({ text, clamp = false }: { text: string; clamp?: boolean }) {
  return (
    <div
      className={`whitespace-pre-wrap break-words border-l-2 border-foreground/15 pl-3 text-muted-foreground ${clamp ? "line-clamp-2" : ""}`}
      data-testid="ask-ai-quote"
    >
      {text}
    </div>
  )
}
