"use client"

import { useState } from "react"
import { cn } from "@/lib/utils"
import { plainFigure } from "@/app/lib/currency/locale-digits"

const SCALE: Record<string, number> = { K: 1e3, M: 1e6, B: 1e9, T: 1e12 }

/** A figure's number ("$137.3M" → 137_300_000, "25.35%" → 25.35); null when it has none. */
function figureNumber(text: string): number | null {
  const match = /(-?[\d,]*\.?\d+)\s*([KMBT])?/i.exec(plainFigure(text))
  if (!match) return null
  const value = Number.parseFloat(match[1].replaceAll(",", ""))
  return Number.isFinite(value) ? value * (match[2] ? SCALE[match[2].toUpperCase()] : 1) : null
}

/**
 * A drift, not news: the figure moved by under 1% (a market's deposits ticking, a price wobbling). It changes in place
 * without rolling; rolling on every tick was fun at first and tiring after a while (Josue, 22 Dec 2026).
 */
export function isSmallChange(from: string, to: string): boolean {
  const a = figureNumber(from)
  const b = figureNumber(to)
  if (a == null || b == null) return false
  if (a === b) return true
  const base = Math.max(Math.abs(a), Math.abs(b))
  return base > 0 && Math.abs(a - b) / base < 0.01
}

/**
 * A number whose digits sit on a drum: when the value changes, only the digits that changed roll to their new place,
 * with a small bounce, and the rest stay still. A number shows at once when it first appears, never rolling in from 0
 * on every page visit, and a change of under 1% swaps in place (`isSmallChange`): the motion is kept for real news
 * (Josue, 22 Dec 2026: "fun but they get annoying after some time"). The digits are drawn by CSS, so the text in the page is the value alone (screen readers, copy and
 * search read it as written). Reduced motion shows the value at once.
 */
export function RollingNumber({ value, className }: { value: string; className?: string }) {
  // The last value and whether reaching it was a small drift (set while rendering, React's "adjust state on a prop
  // change" pattern, so the change paints with the right look in the same frame).
  const [last, setLast] = useState({ value, steady: false })
  if (last.value !== value) setLast({ value, steady: isSmallChange(last.value, value) })

  const chars = Array.from(value)
  let digitIndex = 0
  return (
    <span className={cn("rolling-number", className)} data-steady={last.steady || undefined}>
      {chars.map((char, index) => {
        // Keyed from the right, so "$9.9M" growing to "$10.1M" keeps the digits that stayed on their drums.
        const key = chars.length - index
        if (char >= "0" && char <= "9") {
          const order = digitIndex++
          return (
            <span
              key={key}
              className="roll-digit"
              style={{ ["--d" as string]: Number(char), ["--i" as string]: order }}
            >
              {char}
            </span>
          )
        }
        return (
          <span key={key} className="roll-char">
            {char}
          </span>
        )
      })}
    </span>
  )
}
