"use client"

import { useLayoutEffect, useRef, type RefObject } from "react"
import { cn } from "@/lib/utils"

/** The longest the words wait for each other: a long dictation still comes in within this. */
const MAX_STAGGER_MS = 600
const WORD_STEP_MS = 30
/** The latest the words are done: they take 750 ms each (globals.css `.ask-ai-word-in`) after the last one's wait, with room for a busy page. */
export const REVEAL_MS = 750 + MAX_STAGGER_MS + 1000

export type RevealedRange = { text: string; from: number; to: number }

/** Where `after` differs from `before`: the words a dictation added, or null when none were. */
export function insertedRange(before: string, after: string): { from: number; to: number } | null {
  let from = 0
  while (from < before.length && from < after.length && before[from] === after[from]) from += 1
  let tail = 0
  while (tail < before.length - from && tail < after.length - from && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail += 1
  const to = after.length - tail
  return to > from ? { from, to } : null
}

/**
 * The input's text drawn over it while dictated words come in: they start faint and purple and turn the text's own
 * colour, one after another. It wraps and scrolls as the input does; the input's own text is hidden meanwhile.
 */
export function AskAIRevealedWords({
  reveal,
  inputRef,
  onDone,
  className,
}: {
  reveal: RevealedRange
  inputRef: RefObject<HTMLTextAreaElement | null>
  /** The last word has come in: the input's own text can show again. */
  onDone: () => void
  className?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const input = inputRef.current
    const el = ref.current
    if (!input || !el) return
    const follow = () => {
      el.scrollTop = input.scrollTop
    }
    follow()
    input.addEventListener("scroll", follow)
    return () => input.removeEventListener("scroll", follow)
  }, [inputRef])
  const done = useRef(onDone)
  done.current = onDone
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const ended = (event: Event) => {
      if (event.target === el.querySelector(".ask-ai-word-in:last-of-type")) done.current()
    }
    el.addEventListener("animationend", ended)
    return () => el.removeEventListener("animationend", ended)
  }, [])
  const { text, from, to } = reveal
  const words = text.slice(from, to).split(/(\s+)/)
  const count = words.filter((word) => word.trim()).length
  const step = Math.min(WORD_STEP_MS, MAX_STAGGER_MS / Math.max(1, count))
  let index = 0
  return (
    <div
      ref={ref}
      aria-hidden
      dir="auto"
      data-testid="ask-ai-revealed-words"
      className={cn("pointer-events-none absolute inset-0 overflow-hidden whitespace-pre-wrap break-words text-start text-foreground", className)}
    >
      {text.slice(0, from)}
      {words.map((word, i) =>
        word.trim() ? (
          <span key={i} className="ask-ai-word-in" style={{ animationDelay: `${Math.round(index++ * step)}ms` }}>
            {word}
          </span>
        ) : (
          word
        ),
      )}
      {text.slice(to)}
    </div>
  )
}
