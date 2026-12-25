"use client"

import { startTransition, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react"
import { useAfterFirstFrame } from "@/app/lib/navigation/first-screen"

/** A busy page still gets its next parts within this long. */
const IDLE_TIMEOUT_MS = 800

const ALL = Number.POSITIVE_INFINITY
const NONE: ReadonlySet<string> = new Set()
const never = () => () => undefined

/** How many leading sections it takes to list `rows` rows: whole sections only, so a section never grows once shown. */
export function sectionsForRows(rowCounts: readonly number[], rows: number): number {
  let listed = 0
  const index = rowCounts.findIndex((count) => (listed += count) >= rows)
  return index < 0 ? rowCounts.length : index + 1
}

type Drawn = {
  /** How many leading parts are drawn. */
  count: number
  /** Parts drawn past those: the ones on screen. */
  held: ReadonlySet<string>
}

type Options = {
  /** How many parts lead the server's HTML, and the page until it has hydrated. */
  server: number
  /** How many parts the first screen of a page opened by a click shows. Only called in the browser. */
  onScreen: () => number
  /** How many more parts each step adds. */
  step?: number
  /** The height (px) of the part at `index`, until it has been drawn and measured. */
  estimate: (index: number) => number
  /** The gap (px) between two parts. */
  gap?: number
  /** Measure the parts once drawn, where `estimate` can be off (a title on two lines). */
  measure?: boolean
  /** A part that stays drawn while its page is kept behind another: it holds state of its own. */
  keep?: (id: string) => boolean
}

export type FirstPaintParts = {
  /** Whether the part at `index` is drawn. */
  drawn: (index: number) => boolean
  /** The parts not drawn are still the ones the server sent (outlines that name their rows), not empty room. */
  served: boolean
  /** The ref of a drawn part's outermost element, and of the room that stands for the parts from `id` on. */
  watch: (id: string) => (element: Element | null) => void
  /** The room (px) the parts from `from` up to `to` take together, their gaps included. */
  room: (from: number, to: number) => number
}

/**
 * Which parts (sections, rows) of a long list to draw; the caller holds the exact room of the others, so nothing moves
 * when a part takes its place.
 *
 * - The server's HTML and the page that adopts it draw `server` parts, as before.
 * - A page opened by a click draws the parts on its first screen in its first frame (`useAfterFirstFrame`), checked
 *   against the laid-out page before it is painted.
 * - The rest follow in idle moments, `step` at a time; without waiting once the visitor scrolls or presses, and all at
 *   once on a key (Tab walks every row).
 * - A page reached with Back or Forward draws everything in its first frame.
 * - A page kept behind another gives back all but its first screen and what was on screen when it was left, each
 *   part's room kept as measured, so showing it again draws that much and its scroll position still fits.
 */
export function useFirstPaintParts(
  ids: readonly string[],
  { server, onScreen, step = 2, estimate, gap = 0, measure = false, keep }: Options,
): FirstPaintParts {
  // True on the server and in the hydrating render only.
  const hydrating = useSyncExternalStore(never, () => false, () => true)
  const whole = useAfterFirstFrame()
  const [state, setState] = useState<Drawn>(() => ({
    count: hydrating ? server : whole ? ALL : onScreen(),
    held: NONE,
  }))
  const [served, setServed] = useState(hydrating)
  const visible = useRef(new Set<string>())

  // Cut back while kept behind another page: its first screen, and what was on screen.
  const [wasWhole, setWasWhole] = useState(whole)
  if (whole !== wasWhole) {
    setWasWhole(whole)
    if (!whole) {
      setState({ count: onScreen(), held: new Set([...visible.current, ...(keep ? ids.filter(keep) : [])]) })
      setServed(false)
    }
  }

  const isDrawn = (index: number) => index < state.count || state.held.has(ids[index]!)
  const waiting = ids.some((_, index) => !isDrawn(index))

  const heights = useRef(new Map<string, number>())
  const heightOf = (index: number) => heights.current.get(ids[index]!) ?? estimate(index)
  const room = (from: number, to: number) => {
    let px = 0
    for (let index = from; index < to; index += 1) px += heightOf(index) + (index > from ? gap : 0)
    return px
  }

  const latest = useRef({ ids, isDrawn, heightOf })
  latest.current = { ids, isDrawn, heightOf }
  const elements = useRef(new Map<string, Element>())
  const idOf = useRef(new WeakMap<Element, string>())
  const observers = useRef<{ observe: (element: Element) => void; unobserve: (element: Element) => void }[]>([])
  const refs = useRef(new Map<string, (element: Element | null) => void>())
  const hurried = useRef(false)

  const watch = useCallback((id: string) => {
    let ref = refs.current.get(id)
    if (!ref) {
      ref = (element) => {
        const previous = elements.current.get(id)
        if (previous && previous !== element) {
          for (const observer of observers.current) observer.unobserve(previous)
          elements.current.delete(id)
        }
        if (!element) return
        elements.current.set(id, element)
        idOf.current.set(element, id)
        for (const observer of observers.current) observer.observe(element)
      }
      refs.current.set(id, ref)
    }
    return ref
  }, [])

  // Before the first frame of a page opened by a click, and of one shown again: every part that starts on the first
  // screen is drawn. One read of where the room for the rest starts; the parts' heights say which of them that is.
  useLayoutEffect(() => {
    if (hydrating) return
    const { ids: order, isDrawn: has, heightOf: height } = latest.current
    const first = order.findIndex((_, index) => !has(index))
    const element = first < 0 ? undefined : elements.current.get(order[first]!)
    if (!element) return
    const found: string[] = []
    let top = element.getBoundingClientRect().top + window.scrollY
    for (let index = first; index < order.length && !has(index) && top < window.innerHeight; index += 1) {
      found.push(order[index]!)
      top += height(index) + gap
    }
    if (found.length) setState((current) => ({ ...current, held: new Set([...current.held, ...found]) }))
    // Once each time the page is shown: React runs it again when a kept page comes back.
  }, [])

  // Which drawn parts are on screen, for when the page is left; and each drawn part's height.
  useEffect(() => {
    const drawnId = (element: Element) => {
      const id = idOf.current.get(element)
      const { ids: order, isDrawn: has } = latest.current
      return id !== undefined && has(order.indexOf(id)) ? id : undefined
    }
    const onScreenNow =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver((entries) => {
            for (const entry of entries) {
              const id = idOf.current.get(entry.target)
              if (id === undefined) continue
              if (entry.isIntersecting && drawnId(entry.target)) visible.current.add(id)
              // A part with no box left the screen with its whole page (kept behind another), not by scrolling.
              else if (entry.boundingClientRect.height > 0) visible.current.delete(id)
            }
          })
    const sizes =
      !measure || typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver((entries) => {
            for (const entry of entries) {
              const id = drawnId(entry.target)
              const height = entry.borderBoxSize?.[0]?.blockSize ?? 0
              if (id !== undefined && height > 0) heights.current.set(id, height)
            }
          })
    observers.current = []
    if (onScreenNow) observers.current.push(onScreenNow)
    if (sizes) observers.current.push(sizes)
    for (const element of elements.current.values()) for (const observer of observers.current) observer.observe(element)
    return () => {
      onScreenNow?.disconnect()
      sizes?.disconnect()
      observers.current = []
    }
  }, [measure])

  // The rest, a step per idle moment, once the first frame is painted.
  useEffect(() => {
    if (!waiting || !whole) return
    const more = () =>
      startTransition(() =>
        setState((current) =>
          current.count + step >= latest.current.ids.length
            ? { count: ALL, held: NONE }
            : { ...current, count: current.count + step },
        ),
      )
    if (!hurried.current && typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(more, { timeout: IDLE_TIMEOUT_MS })
      return () => window.cancelIdleCallback(id)
    }
    const id = window.setTimeout(more, hurried.current ? 0 : 200)
    return () => window.clearTimeout(id)
  }, [state, waiting, whole, step])

  useEffect(() => {
    if (!waiting) {
      hurried.current = false
      return
    }
    const everything = () => setState({ count: ALL, held: NONE })
    const hurry = () => {
      hurried.current = true
    }
    const options = { capture: true, passive: true } as const
    const hurries = ["scroll", "wheel", "pointerdown"] as const
    window.addEventListener("keydown", everything, options)
    for (const name of hurries) window.addEventListener(name, hurry, options)
    return () => {
      window.removeEventListener("keydown", everything, options)
      for (const name of hurries) window.removeEventListener(name, hurry, options)
    }
  }, [waiting])

  return { drawn: isDrawn, served, watch, room }
}
