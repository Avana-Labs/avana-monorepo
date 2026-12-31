"use client"

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react"
import { cn } from "@/lib/utils"
import { FIT_STEPS } from "./stat-value-size"

const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect

/** The size a line `naturalPx` wide takes in a `boxPx` box: whole where it fits, else FitFigure's steps (85%, 75%), else just small enough. */
export function fitLineScale(naturalPx: number, boxPx: number): number {
  if (!(naturalPx > 0) || !(boxPx > 0) || naturalPx <= boxPx) return 1
  for (const step of FIT_STEPS) if (naturalPx * step <= boxPx) return step
  return boxPx / naturalPx
}

/**
 * One line of anything (a live figure, a coloured change line) that always fits its box whole: it is drawn smaller
 * rather than cut or run over its neighbour, as FitFigure does for a plain figure. It scales the drawing, so children
 * with their own font size shrink too, and the row keeps its height.
 */
export function FitLine({ children, className }: { children: ReactNode; className?: string }) {
  const box = useRef<HTMLSpanElement>(null)
  const line = useRef<HTMLSpanElement>(null)
  const [scale, setScale] = useState(1)
  useIsomorphicLayoutEffect(() => {
    const element = box.current
    const content = line.current
    if (!element || !content) return
    const measure = () => {
      const boxPx = element.getBoundingClientRect().width
      // offsetWidth is the line's own width, untouched by its scale, rounded to the pixel: a line as wide as its box
      // (a button's word, whose box is the word) fits, and half a pixel of that rounding is never a reason to shrink.
      if (boxPx) setScale(fitLineScale(content.offsetWidth, boxPx + 0.5))
    }
    measure()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    observer.observe(content)
    return () => observer.disconnect()
  }, [])
  return (
    // Its unscaled line is still laid out at full width: clipped sideways, it never widens a table that slides (a long
    // header word made the box scroll past its last column) nor the page.
    <span ref={box} className={cn("block min-w-0 overflow-x-clip", className)} data-fit-line="">
      <span
        ref={line}
        className="inline-block origin-left whitespace-nowrap rtl:origin-right"
        style={scale === 1 ? undefined : ({ transform: `scale(${scale})` } as CSSProperties)}
      >
        {children}
      </span>
    </span>
  )
}
