"use client"

import { useEffect, useState } from "react"
import { cn } from "@/lib/utils"

/** Set once the first page has hydrated: numbers that mount after it pop in, the server's first paint never moves. */
let hydrated = false

/**
 * A number whose digits sit on a drum: when the value changes, only the digits that changed roll to their new place,
 * with a small bounce, and the rest stay still. A number that first appears after the page has loaded (figures that
 * arrive from the network) rolls in from 0, one digit after another. The digits are drawn by CSS, so the text in the
 * page is the value alone (screen readers, copy and search read it as written). Reduced motion shows the value at once.
 */
export function RollingNumber({ value, className }: { value: string; className?: string }) {
  const [popping, setPopping] = useState(() => hydrated)
  useEffect(() => {
    hydrated = true
    if (!popping) return
    // One frame at 0, then every digit rolls to its place.
    const frame = requestAnimationFrame(() => requestAnimationFrame(() => setPopping(false)))
    return () => cancelAnimationFrame(frame)
  }, [popping])

  const chars = Array.from(value)
  let digitIndex = 0
  return (
    <span className={cn("rolling-number", className)} data-popping={popping || undefined}>
      {chars.map((char, index) => {
        // Keyed from the right, so "$9.9M" growing to "$10.1M" keeps the digits that stayed on their drums.
        const key = chars.length - index
        if (char >= "0" && char <= "9") {
          const order = digitIndex++
          return (
            <span
              key={key}
              className="roll-digit"
              style={{ ["--d" as string]: popping ? 0 : Number(char), ["--i" as string]: order }}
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
