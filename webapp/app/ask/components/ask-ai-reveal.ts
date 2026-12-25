"use client"

import { useEffect, useRef, useState } from "react"

/** The reveal drains what has arrived in about this long, so it keeps pace with the model without bursts. */
const CATCH_UP_SECONDS = 0.6
/** Once the reply is whole, what is left of it plays out in this long: nothing more is coming to keep pace with. */
const FINISH_SECONDS = 0.3
const MIN_CHARS_PER_SECOND = 60
const MAX_CHARS_PER_SECOND = 1_200
/** A run this long with no space (a language written without them, a long address) is shown as it comes. */
const LONGEST_WORD = 24

/** The end of the last whole word at or before `at`, so a word is never shown half-written. */
function wordEdge(text: string, at: number): number {
  const end = Math.floor(at)
  for (let index = end; index > end - LONGEST_WORD && index > 0; index -= 1) if (/\s/.test(text[index - 1])) return index
  return end <= LONGEST_WORD ? 0 : end
}

/**
 * A reply as it is played out: the server saves it in chunks several times a second, and this shows it word by word
 * on the screen's own frames, faster when more is waiting and never in blocks. A reply that was already written shows
 * whole; one that finishes mid-play is played to its end, quickly. With motion reduced, or the tab hidden, it shows what there is.
 */
export function useRevealedText(text: string, streaming: boolean): [visible: string, playing: boolean] {
  const [shown, setShown] = useState(streaming ? 0 : text.length)
  const cursor = useRef(shown)
  const latest = useRef(text)
  latest.current = text
  const writing = useRef(streaming)
  writing.current = streaming
  const playing = shown < text.length

  useEffect(() => {
    if (!playing) return
    const still = () => document.hidden || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    let frame = 0
    let last = performance.now()
    /** When the whole reply was first here, on the frames' clock. */
    let wholeAt: number | null = null
    const step = (now: number) => {
      const full = latest.current
      const seconds = Math.min(now - last, 100) / 1_000
      last = now
      wholeAt = writing.current ? null : (wholeAt ?? now - seconds * 1_000)
      const left = full.length - cursor.current
      const rate =
        wholeAt === null
          ? Math.min(MAX_CHARS_PER_SECOND, Math.max(MIN_CHARS_PER_SECOND, left / CATCH_UP_SECONDS))
          : Math.max(MIN_CHARS_PER_SECOND, left / Math.max(seconds, FINISH_SECONDS - (now - seconds * 1_000 - wholeAt) / 1_000))
      cursor.current = still() ? full.length : Math.min(full.length, cursor.current + rate * seconds)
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

/**
 * A reply cut mid-sentence, made whole for the screen: an open code block, bold, code span or link is closed and a
 * table row still being written waits for its end, so no raw `**`, `[`, backtick or `|` flashes before the rest arrives.
 */
export function settleMarkdown(written: string): string {
  if (count(written, /^```/gm) % 2 === 1) return `${written}\n\`\`\``
  // A list, heading or quote mark with nothing after it yet: alone under a line of text, "-" would turn it into a heading.
  const partial = written.replace(/(^|\n)[ \t]*(?:[-*+>]|#{1,6}|\d{1,3}[.)])[ \t]*$/, "$1")
  const gap = partial.lastIndexOf("\n\n")
  const blockStart = gap < 0 ? 0 : gap + 2
  const before = partial.slice(0, blockStart)
  let block = partial.slice(blockStart)
  if (/^\s*\|/.test(block)) {
    // A table shows row by row; its header waits for the line under it, without which it is not a table yet.
    const rows = block.slice(0, block.lastIndexOf("\n") + 1)
    return count(rows, /\n/g) >= 2 ? before + rows : before
  }
  block = block.replace(/\[([^\]\n]*)\]\([^)\n]*$/, "$1").replace(/\[([^\]\n]*)$/, "$1")
  if (count(block, /`/g) % 2 === 1) block += "`"
  if (count(block, /\*\*/g) % 2 === 1) {
    // The closing mark has to touch the last word, or it is not read as one.
    const text = block.trimEnd()
    block = text.endsWith("**") ? text.slice(0, -2) : `${text}**`
  }
  return before + block
}
