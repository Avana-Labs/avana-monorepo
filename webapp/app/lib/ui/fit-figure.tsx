"use client"

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react"
import { flushSync } from "react-dom"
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

type MeasureJob = { value: string; apply: (next: FittedFigure) => void }
const pending = new Map<HTMLSpanElement, MeasureJob>()
let flushQueued = false

/**
 * Every figure waiting to be measured, measured together: all the reads first, so a list of hundreds of figures lays
 * the page out once, not once per figure (each read after a write lays out the whole page again, most of a phone's
 * time on a long list). It runs in the next frame before the page is painted, where the browser lays the page out
 * anyway, so a commit never lays the page out on the spot; a box that changed size is measured as the browser reports it.
 */
function measurePending() {
  flushQueued = false
  watchFonts()
  const jobs = [...pending]
  pending.clear()
  const reads = jobs.map(([element, job]) => {
    if (!element.isConnected || !element.parentElement) return null
    const width = element.clientWidth
    if (!width) return null
    const over = Boolean(element.style.fontSize) || element.textContent !== job.value || element.scrollWidth > width
    return over
      ? { job, width, own: getComputedStyle(element), basePx: parseFloat(getComputedStyle(element.parentElement).fontSize) }
      : { job, width, own: null, basePx: 0 }
  })
  const fits = reads.flatMap((read) => {
    if (!read) return []
    const { job, width, own, basePx } = read
    // clientWidth is rounded, so half a pixel over still fits.
    const next: FittedFigure = own ? fitFigure(job.value, width + 0.5, basePx, (form) => textWidth(form, own, basePx)) : { text: job.value, scale: 1 }
    return [{ job, next }]
  })
  if (fits.length === 0) return
  const apply = () => fits.forEach(({ job, next }) => job.apply(next))
  try {
    flushSync(apply)
  } catch {
    apply()
  }
}

let frameQueued = false

/** `now`: at once (a size change the browser has just laid out); otherwise in the next frame, before it is painted. */
function queueMeasure(element: HTMLSpanElement, job: MeasureJob, now = false) {
  pending.set(element, job)
  if (now || typeof requestAnimationFrame !== "function") {
    if (flushQueued) return
    flushQueued = true
    queueMicrotask(measurePending)
    return
  }
  if (frameQueued) return
  frameQueued = true
  requestAnimationFrame(() => {
    frameQueued = false
    if (pending.size > 0) measurePending()
  })
}

/** Every figure on the page, measured again once the fonts have loaded. */
const liveFigures = new Set<() => void>()

/**
 * Reading `document.fonts.ready` lays the whole page out on the spot (once the fonts have loaded), and every figure read
 * it as it mounted or changed, inside the commit. It is read once, as the figures are first measured, where the
 * page is laid out anyway; when the fonts load, every figure on the page is measured again.
 */
let fontsWatched = false
function watchFonts() {
  if (fontsWatched || fontsReady) return
  fontsWatched = true
  void (document.fonts?.ready ?? Promise.resolve()).then(() => {
    fontsReady = true
    widths.clear()
    for (const measure of liveFigures) measure()
  })
}

/** One observer for every figure, in place of one each, kept while the figure is on the page (not made again each time its value changes). */
const observedMeasures = new WeakMap<Element, () => void>()
let sharedObserver: ResizeObserver | null = null
function observeSize(element: HTMLSpanElement, measure: () => void): () => void {
  if (typeof ResizeObserver === "undefined") return () => undefined
  sharedObserver ??= new ResizeObserver((entries) => {
    for (const entry of entries) observedMeasures.get(entry.target)?.()
  })
  observedMeasures.set(element, measure)
  sharedObserver.observe(element)
  return () => {
    sharedObserver?.unobserve(element)
    observedMeasures.delete(element)
  }
}

/** A figure that always fits its box, on one line, at its size: whole ("$1,234,567.89"), else compact ("$1.23M"). */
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
  const measureNow = useRef<((now?: boolean) => void) | null>(null)

  useIsomorphicLayoutEffect(() => {
    const element = box.current
    if (!element) return
    return observeSize(element, () => measureNow.current?.(true))
  }, [])

  useIsomorphicLayoutEffect(() => {
    const element = box.current
    if (!element) return
    const apply = (next: FittedFigure) =>
      setFitted((current) => {
        const shown = current?.of === value ? current : null
        const same = shown ? shown.text === next.text && shown.scale === next.scale : next.text === value && next.scale === 1
        return same ? current : { ...next, of: value }
      })
    const measure = (now = false) => queueMeasure(element, { value, apply }, now)
    measure()
    measureNow.current = measure
    const remeasure = () => measure()
    liveFigures.add(remeasure)
    return () => {
      liveFigures.delete(remeasure)
      if (measureNow.current === measure) measureNow.current = null
      pending.delete(element)
    }
  }, [value])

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
