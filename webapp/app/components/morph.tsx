"use client"

import * as React from "react"
import type { ReactNode } from "react"
import { usePathname } from "next/navigation"
import { useOptionalRouter } from "@/app/lib/navigation/use-optional-router"
import { getTokenIconMeta } from "@/app/lib/token-icons"
import { sizedLocalIconSrc } from "@/app/lib/local-asset-icons"
import {
  readDetailHandoff,
  writeDetailHandoff,
  writeDetailHandoffIdentity,
  type DetailHandoffIdentity,
} from "@/app/lib/detail-page/detail-handoff"

/**
 * Shared-element morphs between a list and a detail page.
 *
 * The row (or card) a user presses "arms" itself: its token icons, title and headline figure take a
 * view-transition name tied to the destination path. The detail page's hero, and the hero-first
 * loading state that paints before it, carry the same names. On navigation the browser flies them
 * up into the hero; on the way back the hero shrinks into the same row. Nothing else morphs: the
 * chart and the action panel stay put and simply appear (the Uniswap pattern).
 *
 * Only the pressed instance carries the names, so an asset that appears twice on a page (a featured
 * card and a table row, a desktop and a phone layout) never puts two elements under one name.
 * Arming also records what the row knows (icons, title, figure) in the detail hand-over, keyed by the
 * destination (app/lib/detail-page/detail-handoff.ts), so the loading state paints the real hero
 * before the page's data arrives.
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
  /** The figure as a number (USD), which the loading shell formats as the page does. */
  figureUsd?: number
  /** The identity row's chips: a row gives the network and venue, the detail page the contract too. */
  identity?: DetailHandoffIdentity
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

/** The source size the detail hero draws its 48px token icons from (HeroTokenAvatar, DetailHeroLayout.tsx). */
const HERO_ICON_SOURCE_PX = 64

/** Hero icon files already asked for in this tab. */
const warmedIcons = new Set<string>()

/**
 * Fetches the hero's icon files on the press, before the navigation, so the hero-first loading state draws them at
 * once: on a first visit the arrival waited on them (React holds a view transition for images still loading).
 */
function warmHeroIcons(icons: readonly MorphIcon[]) {
  if (typeof window === "undefined" || typeof Image === "undefined") return
  for (const icon of icons) {
    if (!icon.url) continue
    const src = sizedLocalIconSrc(icon.url, HERO_ICON_SOURCE_PX)
    if (warmedIcons.has(src)) continue
    warmedIcons.add(src)
    const image = new Image()
    image.decoding = "async"
    image.src = src
  }
}

/** Readies the destination: refreshes its hand-over with what the row shows now, and fetches its hero icons. */
function prepare(target: MorphTarget) {
  writeDetailHandoff(morphKey(target.href), target)
  warmHeroIcons(target.icons)
}

function arm(target: MorphTarget, instance: string, announce: () => void = notify) {
  const key = morphKey(target.href)
  prepare(target)
  if (armed && armed.key === key && armed.instance === instance) return
  armed = { ...target, key, instance }
  announce()
}

/**
 * Tells the rows once the click under way has reached every handler. Telling them remounts the pressed part, and React
 * finds no handler for a click whose own piece has left the page: told in the capture phase, the row's click did
 * nothing. React listens on the document, so a listener added there now runs right after the row's handler and before
 * the navigation renders, a stopped click included; the timer covers a root inside the page (a test's).
 */
function notifyAfterClick() {
  let told = false
  const tell = () => {
    if (told) return
    told = true
    document.removeEventListener("click", tell)
    notify()
  }
  document.addEventListener("click", tell)
  window.setTimeout(tell, 0)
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

/** The instance a page's hand-over entry stands in as, when another row is armed. */
const HANDOFF_INSTANCE = "handoff"

/**
 * The armed morph, read during render. When it names another page, this page's own hand-over entry (a row pressed
 * earlier, or this page's own from an earlier visit) stands in, so the loading shell still draws the real hero.
 */
export function useArmedMorph(): Armed | null {
  React.useSyncExternalStore(subscribe, snapshot, () => 0)
  const here = morphKey(usePathname() ?? "")
  if (!here) return armed
  const entry = readDetailHandoff(here)
  // The pressed row's morph, with the chips this page left on an earlier visit (T4).
  if (armed && armed.key === here) {
    const identity = entry?.identity ?? armed.identity
    return identity === armed.identity ? armed : { ...armed, identity }
  }
  return entry ? { ...entry, key: here, instance: HANDOFF_INSTANCE } : armed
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
  const router = useOptionalRouter()
  const handlers = React.useMemo(
    () => ({
      ref: (element: Element | null) => {
        if (element) sourceElements.set(instance, element)
        else if (!sourceElements.get(instance)?.isConnected) sourceElements.delete(instance)
      },
      // Intent prefetch: a hover or press starts the detail page's loading shell and code before the click lands.
      onPointerEnter: () => router?.prefetch(targetRef.current.href),
      onPointerDown: () => {
        router?.prefetch(targetRef.current.href)
        // Not armed yet: arming remounts the row's parts, and a browser drops the click when the piece under the
        // mouse is replaced between its press and its release.
        prepare(targetRef.current)
      },
      onKeyDown: (event: React.KeyboardEvent) => {
        if (event.key === "Enter" || event.key === " ") arm(targetRef.current, instance)
      },
      // The click arms, in the capture phase: before the row's own click handler or link navigates, and never in the
      // place of that handler.
      onClickCapture: () => arm(targetRef.current, instance, notifyAfterClick),
    }),
    [instance, router],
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

export type MorphPartName = "icon" | "icon-2" | "title" | "figure"

/** The CSS class each part animates with (globals.css): images scale, text swaps crisp. */
const PART_CLASS: Record<MorphPartName, string> = {
  icon: "morph",
  "icon-2": "morph",
  title: "morph-text",
  figure: "morph-figure",
}

/** Inside a hero-first loading state: `released` once its arrival morph has finished and its parts gave up their names. */
const MorphHandoffContext = React.createContext<{ inHandoff: boolean; released: boolean }>({ inHandoff: false, released: false })

/**
 * Keys whose hero-first loading state still carries the arrival morph. While one does, the page's own hero under that
 * key stays unnamed: named beside it, the hero would pair with the loading state when the page replaces it and run a
 * second morph (the title fading out and back in) instead of replacing it in place. Counted, because React may mount
 * a loading state twice in development.
 */
const handoffHolds = new Map<string, number>()

function holdHandoff(key: string) {
  handoffHolds.set(key, (handoffHolds.get(key) ?? 0) + 1)
  notify()
}

function releaseHandoff(key: string) {
  const count = (handoffHolds.get(key) ?? 0) - 1
  if (count > 0) handoffHolds.set(key, count)
  else handoffHolds.delete(key)
  notify()
}

/** Slightly longer than the arrival morph (`--morph-duration`, 420ms), so it never cuts the flight short. */
const MORPH_HANDOFF_MS = 480

/**
 * Wraps a hero-first loading state. The pressed row flies into it on navigation; once that flight has landed (or the
 * page has replaced the state), the state's parts drop their names and the page's own hero takes them. The page waits
 * for that rather than for a fixed time, so a page that arrives without a loading state names its hero at once and
 * the row flies straight into it.
 */
export function MorphHandoff({ children }: { children: ReactNode }) {
  const key = useHereMorphKey()
  const [released, setReleased] = React.useState(false)
  // A layout effect, so the hold is in place before the page under this state can render its hero.
  React.useLayoutEffect(() => {
    if (released || !key) return undefined
    holdHandoff(key)
    return () => releaseHandoff(key)
  }, [key, released])
  React.useEffect(() => {
    const id = window.setTimeout(() => setReleased(true), MORPH_HANDOFF_MS)
    return () => window.clearTimeout(id)
  }, [])
  const value = React.useMemo(() => ({ inHandoff: true, released }), [released])
  return <MorphHandoffContext.Provider value={value}>{children}</MorphHandoffContext.Provider>
}

/**
 * The view-transition name a part carries now, or undefined while it must stay unnamed.
 *
 * - Inside a hero-first loading state: named until the arrival flight has landed.
 * - The page's own hero (its key is this path): named unless a loading state still carries the arrival.
 * - A row, a card or a flow chip (they name other pages): named whenever its owner turns it on.
 *
 * A part keeps its name while Next keeps its page hidden behind another (the list behind its detail page). React
 * leaves hidden parts out of a transition until their page shows again, and pairs them by the name they had when it
 * shows; dropping the name while hidden made the row miss the hero coming back (no detail-to-list morph).
 */
export function useMorphPartName(key: string, part: MorphPartName, on = true): string | undefined {
  const handoff = React.useContext(MorphHandoffContext)
  React.useSyncExternalStore(subscribe, snapshot, () => 0)
  const here = Boolean(key) && key === morphKey(usePathname() ?? "")
  const yielded = handoff.inHandoff ? handoff.released : here && handoffHolds.has(key)
  return on && key && !yielded ? `morph-${part}-${key}` : undefined
}

/**
 * One morphing part. The row and the detail page wrap their matching pieces in the same part; a
 * part with no partner on the other side simply appears or disappears with its page.
 *
 * A part remounts when its name changes rather than being renamed in place (UX5). React forgets a name only when the
 * part carrying it unmounts: renamed in place (the loading shell's parts giving theirs up once the arrival lands, a row
 * no longer pressed), the old name stays on its books, and the next part to take it, the page's own hero, is reported
 * as a second ViewTransition under one name. The parts wrap icons, a title or a figure, so remounting them is cheap,
 * and an icon already shown is drawn again at once from the browser's image cache.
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
  const name = useMorphPartName(key, part, on)
  return (
    <ViewTransition key={name ?? "unnamed"} name={name} share={PART_CLASS[part]} default="none">
      {children}
    </ViewTransition>
  )
}

/** The instance a detail page arms its own key with: no list row stands behind it. */
const HERE_INSTANCE = "here"

/**
 * The detail page's own hero, offered as the morph target of its path when nothing is armed for it (a direct visit, a
 * refresh, a link from elsewhere). The list opened from the page then has a row that claims the names, so the hero
 * shrinks back into it, and a later visit's loading state already shows the title and icons.
 */
export function useHereMorphTarget(target: Omit<MorphTarget, "href">) {
  const pathname = usePathname() ?? ""
  const key = morphKey(pathname)
  const targetRef = React.useRef(target)
  targetRef.current = target
  const signature = JSON.stringify(target)
  React.useEffect(() => {
    // A row's entry stays: it is what the next press writes again anyway.
    if (key) {
      writeDetailHandoff(key, { ...targetRef.current, href: pathname }, { replace: false })
      const identity = targetRef.current.identity
      if (identity) writeDetailHandoffIdentity(key, identity)
    }
    if (!key || (armed && armed.key === key)) return
    armed = { ...targetRef.current, href: pathname, key, instance: HERE_INSTANCE }
    notify()
  }, [key, pathname, signature])
}

/** The detail page's own morph key: its path. */
export function useHereMorphKey(): string {
  return morphKey(usePathname() ?? "")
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
