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
  count: number
  held: ReadonlySet<string>
}

type Options = {
  /** How many parts lead the server's HTML, and the page until it has hydrated. */
  server: number
  onScreen: () => number
  step?: number
  estimate: (index: number) => number
  gap?: number
  /** Measure the parts once drawn, where `estimate` can be off (a title on two lines). */
  measure?: boolean
  keep?: (id: string) => boolean
}

export type FirstPaintParts = {
  drawn: (index: number) => boolean
  served: boolean
  watch: (id: string) => (element: Element | null) => void
  room: (from: number, to: number) => number
}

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
  }, [])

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
