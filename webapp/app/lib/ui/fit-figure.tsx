"use client"

import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react"
import { cn } from "@/lib/utils"
import { fitFigure, type FittedFigure } from "./stat-value-size"
import { RollingNumber } from "@/app/components/motion/rolling-number"

const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect

let fontsReady = false
let ruler: HTMLSpanElement | null = null
const widths = new Map<string, number>()

function textWidth(text: string, style: CSSStyleDeclaration, px: number): number {
  const key = [text, px, style.fontFamily, style.fontWeight, style.letterSpacing, style.fontVariantNumeric].join("|")
  const known = widths.get(key)
  if (known !== undefined) return known
  if (!ruler?.isConnected) {
    ruler = document.createElement("span")
    ruler.setAttribute("aria-hidden", "true")
    ruler.style.cssText = "position:absolute;left:0;top:0;visibility:hidden;white-space:nowrap;pointer-events:none;contain:content"
    document.body.appendChild(ruler)
  }
  ruler.style.fontFamily = style.fontFamily
  ruler.style.fontWeight = style.fontWeight
  ruler.style.letterSpacing = style.letterSpacing
  ruler.style.fontVariantNumeric = style.fontVariantNumeric
  ruler.style.fontFeatureSettings = style.fontFeatureSettings
  ruler.style.fontSize = `${px}px`
  ruler.textContent = text
  const width = ruler.getBoundingClientRect().width
  ruler.textContent = ""
  if (widths.size > 2_000) widths.clear()
  widths.set(key, width)
  return width
}

/** Where set (the Portfolio page), a figure keeps its column's size: it goes compact ("$25.00M") before it is drawn smaller, so no figure in a column is smaller than the one beside it. */
export const FitFigureCompactFirst = createContext(false)

/** A figure that always fits its box, on one line and in full: it steps its size down, then drops its decimals, then goes compact ("$1,234,567.89", "$1,234,568", "$1.23M"). */
export function FitFigure({
  value,
  className,
  render,
  roll = false,
  ...rest
}: {
  value: string
  className?: string
  roll?: boolean
  /** Colours parts of the figure (muted cents), given the form on screen. It must not change the text or its size. */
  render?: (text: string) => ReactNode
  "data-testid"?: string
}) {
  const box = useRef<HTMLSpanElement>(null)
  const [fitted, setFitted] = useState<(FittedFigure & { of: string }) | null>(null)
  const compactFirst = useContext(FitFigureCompactFirst)

  useIsomorphicLayoutEffect(() => {
    const element = box.current
    if (!element) return
    const measure = () => {
      const width = element.clientWidth
      if (!width || !element.parentElement) return
      let next: FittedFigure = { text: value, scale: 1 }
      if (element.style.fontSize || element.textContent !== value || element.scrollWidth > width) {
        const own = getComputedStyle(element)
        const basePx = parseFloat(getComputedStyle(element.parentElement).fontSize)
        // clientWidth is rounded, so half a pixel over still fits.
        next = fitFigure(value, width + 0.5, basePx, (form) => textWidth(form, own, basePx), compactFirst)
      }
      setFitted((current) => {
        const shown = current?.of === value ? current : null
        const same = shown ? shown.text === next.text && shown.scale === next.scale : next.text === value && next.scale === 1
        return same ? current : { ...next, of: value }
      })
    }
    measure()
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure)
    observer?.observe(element)
    let live = true
    void document.fonts?.ready.then(() => {
      if (!live) return
      if (!fontsReady) {
        fontsReady = true
        widths.clear()
      }
      measure()
    })
    return () => {
      live = false
      observer?.disconnect()
    }
  }, [value, compactFirst])

  const shown = fitted?.of === value ? fitted : { text: value, scale: 1 }
  return (
    <span
      {...rest}
      ref={box}
      data-full={value}
      title={shown.text === value ? undefined : value}
      style={
        shown.scale === 1
          ? undefined
          : ({ fontSize: `${shown.scale}em`, "--fit-full": `${1 / shown.scale}em` } as CSSProperties)
      }
      className={cn(
        "inline-block min-w-0 max-w-full whitespace-nowrap align-baseline",
        // The full figure at full size, unseen and without height: it gives the box its natural width, so a shrunk figure never shrinks its own box.
        "before:invisible before:block before:h-0 before:overflow-hidden before:text-[length:var(--fit-full,1em)] before:content-[attr(data-full)]",
        className,
      )}
    >
      {render ? render(shown.text) : roll ? <RollingNumber value={shown.text} /> : shown.text}
    </span>
  )
}
