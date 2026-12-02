"use client"

import * as React from "react"
import type { ReactNode } from "react"
import { usePathname } from "next/navigation"
import { getTokenIconMeta } from "@/app/lib/token-icons"

/**
 * Shared-element morphs between a list and a detail page.
 *
 * The row (or card) a user presses "arms" itself: its token icons and title take a view-transition
 * name tied to the destination path. The detail page's hero, and the hero-first loading state that
 * paints before it, carry the same names. On navigation the browser flies the small icons and
 * title up into the hero; on the way back the hero shrinks into the same row.
 *
 * Only the pressed instance carries the names, so an asset that appears twice on a page (a featured
 * card and a table row, a desktop and a phone layout) never puts two elements under one name.
 * Arming also records what the row knows (icons, title) so the loading state can paint the real
 * hero before the page's data arrives.
 */

type ViewTransitionProps = {
  children?: ReactNode
  name?: string
  share?: string
  enter?: string
  exit?: string
  update?: string
  default?: string
}

function Passthrough({ children }: ViewTransitionProps) {
  return <>{children}</>
}

const ViewTransition =
  (React as unknown as { ViewTransition?: React.ComponentType<ViewTransitionProps> }).ViewTransition ?? Passthrough

export type MorphIcon = { url?: string | null; label: string; textClass?: string }

/** A morph icon for a token symbol, with an explicit icon URL taking precedence. */
export function morphIcon(symbol: string, url?: string | null): MorphIcon {
  return { url: url ?? getTokenIconMeta(symbol).iconUrl ?? null, label: symbol }
}

export type MorphTarget = {
  /** Destination path; the detail page matches it against its own path. */
  href: string
  title: string
  subtitle?: string
  icons: MorphIcon[]
  /** The row's headline figure (TVL / deposits), shown in the hero's balance line. */
  figure?: string
  /** A sparkline the card draws, stretched into the hero chart frame while the chart loads. */
  series?: readonly number[]
}

type Armed = MorphTarget & { key: string; instance: string }

let armed: Armed | null = null
/** Each source's element. A page kept hidden behind another stays in the document. */
const sourceElements = new Map<string, Element>()
const listeners = new Set<() => void>()
let version = 0

function notify() {
  version += 1
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function snapshot() {
  return version
}

/** Path → the key both ends of a morph share. Query strings and encoding do not change it. */
export function morphKey(href: string): string {
  let path = href.split(/[?#]/)[0] ?? ""
  try {
    path = decodeURIComponent(path)
  } catch {
    // keep the raw path
  }
  return path.replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "")
}

function arm(target: MorphTarget, instance: string) {
  const key = morphKey(target.href)
  if (armed && armed.key === key && armed.instance === instance) return
  armed = { ...target, key, instance }
  notify()
}

/**
 * Whether `instance` carries the names for `key`: the pressed instance while it is mounted. When
 * the list re-renders from scratch (going back to a list that was unmounted), the pressed instance
 * is gone and the first matching row to render takes over, so the hero can shrink into it.
 */
function claims(key: string, instance: string): boolean {
  if (!armed || armed.key !== key) return false
  if (armed.instance !== instance && !sourceElements.get(armed.instance)?.isConnected) {
    armed = { ...armed, instance }
  }
  return armed.instance === instance
}

/** The armed morph, read during render. */
export function useArmedMorph(): Armed | null {
  React.useSyncExternalStore(subscribe, snapshot, () => 0)
  return armed
}

/**
 * For a list row or card that opens `target.href`. Spread `handlers` on the pressable element
 * and pass `on` to the row's `MorphPart`s.
 */
export function useMorphSource(target: MorphTarget) {
  const instance = React.useId()
  React.useSyncExternalStore(subscribe, snapshot, () => 0)
  const key = morphKey(target.href)
  const on = claims(key, instance)
  const targetRef = React.useRef(target)
  targetRef.current = target
  const handlers = React.useMemo(
    () => ({
      ref: (element: Element | null) => {
        if (element) sourceElements.set(instance, element)
        else if (!sourceElements.get(instance)?.isConnected) sourceElements.delete(instance)
      },
      onPointerDown: () => arm(targetRef.current, instance),
      onKeyDown: (event: React.KeyboardEvent) => {
        if (event.key === "Enter" || event.key === " ") arm(targetRef.current, instance)
      },
    }),
    [instance],
  )
  React.useEffect(
    () => () => {
      // Drop the entry once the element has really left the document (not when hidden).
      if (!sourceElements.get(instance)?.isConnected) sourceElements.delete(instance)
    },
    [instance],
  )
  return { on, morphKey: key, handlers }
}

export type MorphPartName = "surface" | "icon" | "icon-2" | "title" | "figure" | "chart" | "panel"

/** The CSS class each part animates with (globals.css): images scale, text swaps crisp, boxes stretch. */
const PART_CLASS: Record<MorphPartName, string> = {
  surface: "morph-surface",
  icon: "morph",
  "icon-2": "morph",
  title: "morph-text",
  figure: "morph-figure",
  chart: "morph-chart",
  panel: "morph-panel",
}

/** Inside a hero-first loading state: `released` once its arrival morph has finished and its parts gave up their names. */
const MorphHandoffContext = React.createContext<{ inHandoff: boolean; released: boolean }>({ inHandoff: false, released: false })

/** Keys a loading state still holds (mounted, not released): the real hero leaves those names to it until then. */
const held = new Map<string, number>()

/**
 * Records that a loading state holds `key`, during its render, so a hero rendered after it in the same pass already
 * sees it (an effect would run too late: both would commit under one name). Returns the release, which is idempotent
 * and also runs by itself after `ms`, so a render React throws away cannot hold the names for good. Releasing tells
 * the heroes to take their names back.
 */
function holdDuringRender(key: string, ms: number): () => void {
  held.set(key, (held.get(key) ?? 0) + 1)
  let done = false
  const release = () => {
    if (done) return
    done = true
    window.clearTimeout(timer)
    const left = (held.get(key) ?? 1) - 1
    if (left > 0) held.set(key, left)
    else held.delete(key)
    notify()
  }
  const timer = typeof window === "undefined" ? 0 : window.setTimeout(release, ms)
  return release
}

/** Slightly longer than the arrival morph (`--morph-duration`, 420ms), so it never cuts the flight short. */
const MORPH_HANDOFF_MS = 480

/**
 * Wraps a hero-first loading state. The pressed row flies into it on navigation; once that flight has landed, the
 * state's parts drop their names. Otherwise the page's real hero, mounting under the same names when its data
 * arrives, would pair with the loading hero and run a second morph (the title fading out and back in at the end).
 */
export function MorphHandoff({ morphKey: key, children }: { morphKey: string; children: ReactNode }) {
  const [released, setReleased] = React.useState(false)
  React.useEffect(() => {
    const id = window.setTimeout(() => setReleased(true), MORPH_HANDOFF_MS)
    return () => window.clearTimeout(id)
  }, [])
  // While this state holds the names, a real hero mounting beside it (in the same commit, as a segment streams in) must
  // not take them too: two mounted transitions under one name make the browser abort the view transition.
  const release = React.useRef<(() => void) | null>(null)
  if (typeof window !== "undefined" && key && !released && !release.current) release.current = holdDuringRender(key, MORPH_HANDOFF_MS + 120)
  React.useEffect(() => {
    if (!released) return
    release.current?.()
  }, [released])
  React.useEffect(() => () => release.current?.(), [])
  const value = React.useMemo(() => ({ inHandoff: true, released }), [released])
  return <MorphHandoffContext.Provider value={value}>{children}</MorphHandoffContext.Provider>
}

/**
 * One morphing part. The row and the detail page wrap their matching pieces in the same part; a
 * part with no partner on the other side simply appears or disappears with its page.
 */
export function MorphPart({
  morphKey: key,
  part,
  on = true,
  children,
}: {
  morphKey: string
  part: MorphPartName
  on?: boolean
  children: ReactNode
}) {
  const handoff = React.useContext(MorphHandoffContext)
  React.useSyncExternalStore(subscribe, snapshot, () => 0)
  const yielded = handoff.inHandoff ? handoff.released : held.has(key)
  return (
    <ViewTransition
      name={on && key && !yielded ? `morph-${part}-${key}` : undefined}
      share={PART_CLASS[part]}
      default="none"
    >
      {children}
    </ViewTransition>
  )
}

/** The detail page's own morph key: its path. */
export function useHereMorphKey(): string {
  return morphKey(usePathname() ?? "")
}

/** A sparkline drawn edge to edge in its box (featured cards and the hero-first chart frame). */
export function MorphSparkline({ values, className }: { values: readonly number[]; className?: string }) {
  const finite = values.filter((value) => Number.isFinite(value))
  if (finite.length < 2) return null
  const min = Math.min(...finite)
  const span = Math.max(...finite) - min || 1
  const step = 100 / (finite.length - 1)
  const d = finite
    .map((value, index) => `${index === 0 ? "M" : "L"}${(index * step).toFixed(2)},${(100 - ((value - min) / span) * 90 - 5).toFixed(2)}`)
    .join(" ")
  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" className={className} aria-hidden>
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke" strokeLinecap="round" />
    </svg>
  )
}

/** `useMorphSource` for rows rendered inline in a list's `map`. */
export function MorphSource({
  target,
  children,
}: {
  target: MorphTarget
  children: (morph: ReturnType<typeof useMorphSource>) => ReactNode
}) {
  return <>{children(useMorphSource(target))}</>
}

/** The header's active-section underline: one element that glides between tabs on navigation. */
export function NavIndicator() {
  return (
    <ViewTransition name="nav-indicator" share="nav-indicator" default="none">
      <span aria-hidden className="pointer-events-none absolute inset-x-3 -bottom-px h-0.5 rounded-full bg-foreground" />
    </ViewTransition>
  )
}

type MorphScopeValue = { key: string; owner: { current: string | null } }

const MorphScopeContext = React.createContext<MorphScopeValue | null>(null)

/**
 * Ties a full-screen flow to the page it opened from: the flow's asset chip takes the opening
 * page's hero-icon name, so the icon carries from the hero into the flow and back on close.
 */
export function MorphScope({ fromHref, children }: { fromHref?: string; children: ReactNode }) {
  const key = fromHref ? morphKey(fromHref) : ""
  const owner = React.useRef<string | null>(null)
  const value = React.useMemo(() => (key ? { key, owner } : null), [key])
  return <MorphScopeContext.Provider value={value}>{children}</MorphScopeContext.Provider>
}

/** The flow's one asset icon that morphs with the opening page's hero icon (the first to claim it). */
export function ScopedMorphIcon({ children }: { children: ReactNode }) {
  const scope = React.useContext(MorphScopeContext)
  const id = React.useId()
  if (scope && scope.owner.current == null) scope.owner.current = id
  const on = Boolean(scope && scope.owner.current === id)
  return (
    <MorphPart morphKey={scope?.key ?? ""} part="icon" on={on}>
      {children}
    </MorphPart>
  )
}

/** A detail-page part keyed by the page's own path (the receiving end of a row's morph). */
export function HereMorph({ part, children }: { part: MorphPartName; children: ReactNode }) {
  return (
    <MorphPart morphKey={useHereMorphKey()} part={part}>
      {children}
    </MorphPart>
  )
}
