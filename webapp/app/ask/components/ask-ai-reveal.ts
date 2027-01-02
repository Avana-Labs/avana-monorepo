"use client"

import { useEffect, useRef, useState } from "react"

/** Before any pace is known, words start at about this many characters a second. */
const START_CHARS_PER_SECOND = 120
/** A natural reading pace; faster only to catch up, never as the usual speed. */
const COMFORT_CHARS_PER_SECOND = 260
const MIN_CHARS_PER_SECOND = 40
const MAX_CHARS_PER_SECOND = 1_200
/** Words kept in hand while the reply is written, so the pace never stops between saved chunks. */
const LAG_SECONDS = 0.8
/** With the hand nearly empty, the pace eases to this share of its usual speed rather than stopping dead. */
const SLOW_SHARE = 0.5
/** Words waiting beyond the hand are worked off over about this long, so a big chunk speeds the pace up only gently. */
const CATCH_UP_SECONDS = 3
/** The words shown never trail what has arrived by more than about this long. */
const MAX_LAG_SECONDS = 3
/** How long the arrival pace is averaged over. */
const ARRIVAL_SECONDS = 1
/** How fast the pace follows a change in what is waiting: no burst when a chunk lands. */
const EASE_SECONDS = 0.35
/** Once the reply is whole, the rest keeps the pace it had and speeds up only as far as it must to end within this long. */
const FINISH_SECONDS = 3
/** A page that is shown but draws no frames for this long (its window covered, its panel out of view) shows the words that have arrived at once. */
const STALL_MS = 500
/** A run this long with no space (a language written without them, a long address) is shown as it comes. */
const LONGEST_WORD = 24

/** The end of the last whole word at or before `at`, so a word is never shown half-written. */
export function wordEdge(text: string, at: number): number {
  const end = Math.floor(at)
  if (end >= text.length) return text.length
  for (let index = end; index > end - LONGEST_WORD && index > 0; index -= 1) if (/\s/.test(text[index - 1]!)) return index
  return end <= LONGEST_WORD ? 0 : end
}

export type RevealPace = {
  cursor: number
  rate: number
  finishBy: number | null
  /** Characters a second the reply arrives at, averaged; 0 until known. */
  arrival?: number
  /** The length last seen, and when it grew. */
  seen?: number
  seenAt?: number
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))

/** The pace wanted while the reply is still written: the arrival pace held near a reading speed, a little slower as the words in hand run low, a little faster as they pile up. */
export function wantedRate(left: number, arrival: number): number {
  const steady = clamp(arrival || START_CHARS_PER_SECOND, MIN_CHARS_PER_SECOND, COMFORT_CHARS_PER_SECOND)
  const hand = steady * LAG_SECONDS
  const wanted = left <= hand ? steady * (SLOW_SHARE + (1 - SLOW_SHARE) * (left / hand)) : steady + (left - hand) / CATCH_UP_SECONDS
  return clamp(Math.max(wanted, left / MAX_LAG_SECONDS), MIN_CHARS_PER_SECOND, MAX_CHARS_PER_SECOND)
}

/** One frame of the reveal: `length` arrived so far, `seconds` since the last frame, `now` in seconds. */
export function revealStep(pace: RevealPace, length: number, writing: boolean, seconds: number, now: number): RevealPace {
  let arrival = pace.arrival ?? 0
  let seen = pace.seen
  let seenAt = pace.seenAt
  if (seen === undefined || seenAt === undefined) {
    seen = length
    seenAt = now
  } else if (length > seen) {
    const gap = Math.max(now - seenAt, 1 / 60)
    const sample = (length - seen) / gap
    arrival = arrival ? arrival + (sample - arrival) * (1 - Math.exp(-gap / ARRIVAL_SECONDS)) : sample
    seen = length
    seenAt = now
  }
  const left = Math.max(0, length - pace.cursor)
  const kept = { arrival, seen, seenAt }
  if (left === 0) return { ...pace, ...kept, finishBy: writing ? null : pace.finishBy }
  let rate = pace.rate
  let finishBy = pace.finishBy
  if (writing) {
    rate += (wantedRate(left, arrival) - rate) * (1 - Math.exp(-seconds / EASE_SECONDS))
    finishBy = null
  } else {
    finishBy ??= now + Math.min(FINISH_SECONDS, left / Math.max(rate, MIN_CHARS_PER_SECOND))
    rate = Math.max(rate, MIN_CHARS_PER_SECOND, left / Math.max(finishBy - now, seconds, 1 / 60))
  }
  return { cursor: Math.min(length, pace.cursor + rate * seconds), rate, finishBy, ...kept }
}

/** Where a reveal starts: a reply already written (history, a reload) or a reader who asked for less motion sees it all at once. */
export function firstShown(length: number, streaming: boolean, reducedMotion: boolean, resumed?: number): number {
  if (resumed !== undefined) return Math.min(resumed, length)
  return streaming && !reducedMotion ? 0 : length
}

const prefersLessMotion = () => typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)

/** Where a reply's reveal stood, so a reply that mounts again (its list re-keyed as the answer is saved) carries on from there instead of showing the rest at once. */
const progress = new Map<string, { shown: number; at: number }>()
const PROGRESS_FRESH_MS = 5_000

/** A reply as it is played out: the server saves it in chunks several times a second, and this shows it word by word on the screen's own frames, at a pace that follows what has arrived and stays even to the last word. */
export function useRevealedText(text: string, streaming: boolean, revealKey?: string): [visible: string, playing: boolean] {
  const [shown, setShown] = useState(() => {
    const saved = revealKey ? progress.get(revealKey) : undefined
    return firstShown(text.length, streaming, prefersLessMotion(), saved && Date.now() - saved.at < PROGRESS_FRESH_MS ? saved.shown : undefined)
  })
  const cursor = useRef(shown)
  const pace = useRef<RevealPace>({ cursor: shown, rate: START_CHARS_PER_SECOND, finishBy: null })
  const latest = useRef(text)
  latest.current = text
  const writing = useRef(streaming)
  writing.current = streaming
  // A finished answer that was shown whole and then gains words after its reads arrive (a venue table's added
  // columns, amounts in another currency) shows them at once: it is never written again.
  const [seen, setSeen] = useState(text)
  if (text !== seen) {
    setSeen(text)
    if (!streaming && shown >= seen.length && text.length > shown) {
      setShown(text.length)
      cursor.current = text.length
      pace.current = { ...pace.current, cursor: text.length }
    }
  }
  const playing = shown < text.length

  useEffect(() => {
    if (!revealKey) return
    if (playing) progress.set(revealKey, { shown, at: Date.now() })
    else progress.delete(revealKey)
  }, [playing, revealKey, shown])

  useEffect(() => {
    if (!playing) return
    const still = () => document.hidden || prefersLessMotion()
    let frame = 0
    let last = performance.now()
    const step = (now: number) => {
      const full = latest.current
      const seconds = Math.min(now - last, 100) / 1_000
      last = now
      const from = { ...pace.current, cursor: cursor.current }
      pace.current = still() ? { ...from, cursor: full.length } : revealStep(from, full.length, writing.current, seconds, now / 1_000)
      cursor.current = pace.current.cursor
      const edge = wordEdge(full, cursor.current)
      setShown((was) => Math.max(was, edge))
      frame = requestAnimationFrame(step)
    }
    const showAll = () => document.hidden && setShown(latest.current.length)
    // The frames above are the only steps: a browser that draws none leaves the reply cut mid-sentence until a reload.
    const stalled = window.setInterval(() => {
      if (performance.now() - last < STALL_MS) return
      cursor.current = latest.current.length
      pace.current = { ...pace.current, cursor: cursor.current }
      setShown(latest.current.length)
    }, STALL_MS)
    frame = requestAnimationFrame(step)
    document.addEventListener("visibilitychange", showAll)
    return () => {
      cancelAnimationFrame(frame)
      window.clearInterval(stalled)
      document.removeEventListener("visibilitychange", showAll)
    }
  }, [playing])

  return [playing ? text.slice(0, shown) : text, playing]
}

const count = (text: string, mark: RegExp) => text.match(mark)?.length ?? 0

const TABLE_LINE = /^[ \t]*\|/

/**
 * A reply cut where it stands, drawn without its half-written marks: a fence is closed, a bold, italic, strike or code
 * span is closed or dropped, a link shows its words, a citation number waits for its "]", and a table shows only its
 * finished rows (its header once a first row is whole), so no raw "**", "|" or "[1" flashes while the words arrive.
 */
export function settleMarkdown(written: string): string {
  if (count(written, /^```/gm) % 2 === 1) return `${written}\n\`\`\``
  const partial = written.replace(/(^|\n)[ \t]*(?:[-*+>]|#{1,6}|\d{1,3}[.)])[ \t]*$/, "$1")
  const gap = partial.lastIndexOf("\n\n")
  const blockStart = gap < 0 ? 0 : gap + 2
  const before = partial.slice(0, blockStart)
  let block = partial.slice(blockStart)
  // A table, at the block's start or under a line that leads into it: whole rows only, and none until one body row is.
  const lines = block.split("\n")
  const tableAt = lines.findIndex((line) => TABLE_LINE.test(line))
  if (tableAt >= 0 && lines.slice(tableAt).every((line) => TABLE_LINE.test(line) || !line.trim())) {
    const lead = lines.slice(0, tableAt).join("\n")
    const table = lines.slice(tableAt).join("\n")
    const rows = table.slice(0, table.lastIndexOf("\n") + 1)
    const settledLead = tableAt > 0 ? settleInline(lead) : ""
    if (count(rows, /\n/g) >= 3) return before + (settledLead ? `${settledLead}\n` : "") + rows
    return before + settledLead
  }
  block = settleInline(block)
  return before + block
}

function settleInline(text: string): string {
  let block = text
    .replace(/\s?\[\d{0,2}(?:\s*,\s*\d{0,2})*$/, "")
    .replace(/\[([^\]\n]*)\]\([^)\n]*$/, "$1")
    .replace(/\[([^\]\n]*)$/, "$1")
  if (count(block, /`/g) % 2 === 1) block += "`"
  if (count(block, /\*\*/g) % 2 === 1) {
    const trimmed = block.trimEnd()
    block = trimmed.endsWith("**") ? trimmed.slice(0, -2) : `${trimmed}**`
  }
  if (count(block, /~~/g) % 2 === 1) {
    const trimmed = block.trimEnd()
    block = trimmed.endsWith("~~") ? trimmed.slice(0, -2) : `${trimmed}~~`
  }
  // A lone "*" opens an italic (list bullets and "**" aside): an odd one is closed, or dropped when nothing follows it.
  const singles = count(block.replace(/^[ \t]*\*[ \t]/gm, "").replace(/\*\*/g, ""), /\*/g)
  if (singles % 2 === 1) {
    const trimmed = block.trimEnd()
    block = trimmed.endsWith("*") && !trimmed.endsWith("**") ? trimmed.slice(0, -1) : `${trimmed}*`
  }
  return block
}
