"use client"

import { useEffect, useRef, useState } from "react"

/** While the reply is written, the words shown trail what has arrived by about this long. */
const LAG_SECONDS = 0.6
/** How fast the pace follows a change in how much is waiting: no burst when a saved chunk lands. */
const EASE_SECONDS = 0.35
/** Once the reply is whole, the rest keeps the pace it had and speeds up only as far as it must to end within this long. */
const FINISH_SECONDS = 2.5
const MIN_CHARS_PER_SECOND = 40
const MAX_CHARS_PER_SECOND = 1_500
/** A run this long with no space (a language written without them, a long address) is shown as it comes. */
const LONGEST_WORD = 24

/** The end of the last whole word at or before `at`, so a word is never shown half-written. */
function wordEdge(text: string, at: number): number {
  const end = Math.floor(at)
  for (let index = end; index > end - LONGEST_WORD && index > 0; index -= 1) if (/\s/.test(text[index - 1])) return index
  return end <= LONGEST_WORD ? 0 : end
}

export type RevealPace = { cursor: number; rate: number; finishBy: number | null }

/** One frame of the reveal: `seconds` since the last frame, `now` in seconds. The pace eases toward what is waiting and never drops to a flush when the reply ends. */
export function revealStep(pace: RevealPace, length: number, writing: boolean, seconds: number, now: number): RevealPace {
  const left = Math.max(0, length - pace.cursor)
  if (left === 0) return { ...pace, finishBy: writing ? null : pace.finishBy }
  let rate = pace.rate
  let finishBy = pace.finishBy
  if (writing) {
    const wanted = Math.min(MAX_CHARS_PER_SECOND, Math.max(MIN_CHARS_PER_SECOND, left / LAG_SECONDS))
    rate += (wanted - rate) * (1 - Math.exp(-seconds / EASE_SECONDS))
    finishBy = null
  } else {
    finishBy ??= now + Math.min(FINISH_SECONDS, left / Math.max(rate, MIN_CHARS_PER_SECOND))
    rate = Math.max(rate, MIN_CHARS_PER_SECOND, left / Math.max(finishBy - now, seconds, 1 / 60))
  }
  return { cursor: Math.min(length, pace.cursor + rate * seconds), rate, finishBy }
}

/** Where a reply's reveal stood, so a reply that mounts again (its list re-keyed as the answer is saved) carries on from there instead of showing the rest at once. */
const progress = new Map<string, { shown: number; at: number }>()
const PROGRESS_FRESH_MS = 5_000

/** A reply as it is played out: the server saves it in chunks several times a second, and this shows it word by word on the screen's own frames, at a pace that follows what has arrived and stays even to the last word. */
export function useRevealedText(text: string, streaming: boolean, revealKey?: string): [visible: string, playing: boolean] {
  const [shown, setShown] = useState(() => {
    const saved = revealKey ? progress.get(revealKey) : undefined
    if (saved && Date.now() - saved.at < PROGRESS_FRESH_MS) return Math.min(saved.shown, text.length)
    return streaming ? 0 : text.length
  })
  const cursor = useRef(shown)
  const pace = useRef<RevealPace>({ cursor: shown, rate: MIN_CHARS_PER_SECOND, finishBy: null })
  const latest = useRef(text)
  latest.current = text
  const writing = useRef(streaming)
  writing.current = streaming
  const playing = shown < text.length

  useEffect(() => {
    if (!revealKey) return
    if (playing) progress.set(revealKey, { shown, at: Date.now() })
    else progress.delete(revealKey)
  }, [playing, revealKey, shown])

  useEffect(() => {
    if (!playing) return
    const still = () => document.hidden || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    let frame = 0
    let last = performance.now()
    const step = (now: number) => {
      const full = latest.current
      const seconds = Math.min(now - last, 100) / 1_000
      last = now
      const from = { ...pace.current, cursor: cursor.current }
      pace.current = still() ? { ...from, cursor: full.length } : revealStep(from, full.length, writing.current, seconds, now / 1_000)
      cursor.current = pace.current.cursor
      const edge = cursor.current >= full.length ? full.length : wordEdge(full, cursor.current)
      setShown((was) => Math.max(was, edge))
      frame = requestAnimationFrame(step)
    }
    const showAll = () => document.hidden && setShown(latest.current.length)
    frame = requestAnimationFrame(step)
    document.addEventListener("visibilitychange", showAll)
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener("visibilitychange", showAll)
    }
  }, [playing])

  return [playing ? text.slice(0, shown) : text, playing]
}

const count = (text: string, mark: RegExp) => text.match(mark)?.length ?? 0

export function settleMarkdown(written: string): string {
  if (count(written, /^```/gm) % 2 === 1) return `${written}\n\`\`\``
  const partial = written.replace(/(^|\n)[ \t]*(?:[-*+>]|#{1,6}|\d{1,3}[.)])[ \t]*$/, "$1")
  const gap = partial.lastIndexOf("\n\n")
  const blockStart = gap < 0 ? 0 : gap + 2
  const before = partial.slice(0, blockStart)
  let block = partial.slice(blockStart)
  if (/^\s*\|/.test(block)) {
    const rows = block.slice(0, block.lastIndexOf("\n") + 1)
    return count(rows, /\n/g) >= 2 ? before + rows : before
  }
  block = block.replace(/\[([^\]\n]*)\]\([^)\n]*$/, "$1").replace(/\[([^\]\n]*)$/, "$1")
  if (count(block, /`/g) % 2 === 1) block += "`"
  if (count(block, /\*\*/g) % 2 === 1) {
    const text = block.trimEnd()
    block = text.endsWith("**") ? text.slice(0, -2) : `${text}**`
  }
  return before + block
}
