"use client"

import { useState } from "react"
import { cn } from "@/lib/utils"
import { plainFigure } from "@/app/lib/currency/locale-digits"

const SCALE: Record<string, number> = { K: 1e3, M: 1e6, B: 1e9, T: 1e12 }

function figureNumber(text: string): number | null {
  const match = /(-?[\d,]*\.?\d+)\s*([KMBT])?/i.exec(plainFigure(text))
  if (!match) return null
  const value = Number.parseFloat(match[1].replaceAll(",", ""))
  return Number.isFinite(value) ? value * (match[2] ? SCALE[match[2].toUpperCase()] : 1) : null
}

export function isSmallChange(from: string, to: string): boolean {
  const a = figureNumber(from)
  const b = figureNumber(to)
  if (a == null || b == null) return false
  if (a === b) return true
  const base = Math.max(Math.abs(a), Math.abs(b))
  return base > 0 && Math.abs(a - b) / base < 0.01
}

/** A number shows at once when it first appears, never rolling in from 0 on every page visit, and a change of under 1% swaps in place (`isSmallChange`): the motion is kept for real news. */
export function RollingNumber({ value, className }: { value: string; className?: string }) {
  const [last, setLast] = useState({ value, steady: false })
  if (last.value !== value) setLast({ value, steady: isSmallChange(last.value, value) })

  const chars = Array.from(value)
  let digitIndex = 0
  return (
    <span className={cn("rolling-number", className)} data-steady={last.steady || undefined}>
      {chars.map((char, index) => {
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
