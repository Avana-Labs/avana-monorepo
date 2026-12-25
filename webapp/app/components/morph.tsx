"use client"

import * as React from "react"
import type { ReactNode } from "react"
import { usePathname } from "next/navigation"
import { useOptionalRouter } from "@/app/lib/navigation/use-optional-router"
import { getTokenIconMeta } from "@/app/lib/token-icons"
import { localIconSrc } from "@/app/lib/local-asset-icons"
import {
  readDetailHandoff,
  writeDetailHandoff,
  writeDetailHandoffIdentity,
  type DetailHandoffIdentity,
} from "@/app/lib/detail-page/detail-handoff"

/** Only the pressed instance carries the names, so an asset that appears twice on a page (a featured card and a table row, a desktop and a phone layout) never puts two elements under one name. */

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

export function morphIcon(symbol: string, url?: string | null): MorphIcon {
  return { url: url ?? getTokenIconMeta(symbol).iconUrl ?? null, label: symbol }
}

export type MorphTarget = {
  href: string
  title: string
  subtitle?: string
  icons: MorphIcon[]
  figure?: string
  figureUsd?: number
  /** The identity row's chips: a row gives the network and venue, the detail page the contract too. */
  identity?: DetailHandoffIdentity
}

type Armed = MorphTarget & { key: string; instance: string }

let armed: Armed | null = null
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

export function morphKey(href: string): string {
  let path = href.split(/[?#]/)[0] ?? ""
  try {
    path = decodeURIComponent(path)
  } catch {
    // keep the raw path
  }
  return path.replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "")
}

const warmedIcons = new Set<string>()

function warmHeroIcons(icons: readonly MorphIcon[]) {
  if (typeof window === "undefined" || typeof Image === "undefined") return
  for (const icon of icons) {
    if (!icon.url) continue
    const src = localIconSrc(icon.url)
    if (warmedIcons.has(src)) continue
    warmedIcons.add(src)
    const image = new Image()
    image.decoding = "async"
    image.src = src
  }
}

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

function claims(key: string, instance: string): boolean {
  if (!armed || armed.key !== key) return false
  if (armed.instance !== instance && !sourceElements.get(armed.instance)?.isConnected) {
    armed = { ...armed, instance }
  }
  return armed.instance === instance
}

const HANDOFF_INSTANCE = "handoff"

export function useArmedMorph(): Armed | null {
  React.useSyncExternalStore(subscribe, snapshot, () => 0)
  const here = morphKey(usePathname() ?? "")
  if (!here) return armed
  const entry = readDetailHandoff(here)
  if (armed && armed.key === here) {
    const identity = entry?.identity ?? armed.identity
    return identity === armed.identity ? armed : { ...armed, identity }
  }
  return entry ? { ...entry, key: here, instance: HANDOFF_INSTANCE } : armed
}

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
      onPointerEnter: () => router?.prefetch(targetRef.current.href, { kind: "full" }),
      onPointerDown: () => {
        router?.prefetch(targetRef.current.href, { kind: "full" })
        prepare(targetRef.current)
      },
      onKeyDown: (event: React.KeyboardEvent) => {
        if (event.key === "Enter" || event.key === " ") arm(targetRef.current, instance)
      },
      // The click arms, in the capture phase: before the row's own click handler or link navigates, and never in the place of that handler.
      onClickCapture: () => arm(targetRef.current, instance, notifyAfterClick),
    }),
    [instance, router],
  )
  React.useEffect(
    () => () => {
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

const MorphHandoffContext = React.createContext<{ inHandoff: boolean; released: boolean }>({ inHandoff: false, released: false })

/** Keys whose hero-first loading state still carries the arrival morph. Counted, because React may mount a loading state twice in development. */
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

export function MorphHandoff({ children }: { children: ReactNode }) {
  const key = useHereMorphKey()
  const [released, setReleased] = React.useState(false)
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

/** The view-transition name a part carries now, or undefined while it must stay unnamed. - Inside a hero-first loading state: named until the arrival flight has landed. - The page's own hero (its key is this path): named unless a loading state still carries the arrival. - A row, a card or a flow chip (they name other pages): named whenever its owner turns it on. */
export function useMorphPartName(key: string, part: MorphPartName, on = true): string | undefined {
  const handoff = React.useContext(MorphHandoffContext)
  React.useSyncExternalStore(subscribe, snapshot, () => 0)
  const here = Boolean(key) && key === morphKey(usePathname() ?? "")
  const yielded = handoff.inHandoff ? handoff.released : here && handoffHolds.has(key)
  return on && key && !yielded ? `morph-${part}-${key}` : undefined
}

/** One morphing part. The parts wrap icons, a title or a figure, so remounting them is cheap, and an icon already shown is drawn again at once from the browser's image cache. */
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

const HERE_INSTANCE = "here"

export function useHereMorphTarget(target: Omit<MorphTarget, "href">) {
  const pathname = usePathname() ?? ""
  const key = morphKey(pathname)
  const targetRef = React.useRef(target)
  targetRef.current = target
  const signature = JSON.stringify(target)
  React.useEffect(() => {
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

export function useHereMorphKey(): string {
  return morphKey(usePathname() ?? "")
}

export function MorphSource({
  target,
  children,
}: {
  target: MorphTarget
  children: (morph: ReturnType<typeof useMorphSource>) => ReactNode
}) {
  return <>{children(useMorphSource(target))}</>
}

type MorphScopeValue = { key: string; owner: { current: string | null } }

const MorphScopeContext = React.createContext<MorphScopeValue | null>(null)

export function MorphScope({ fromHref, children }: { fromHref?: string; children: ReactNode }) {
  const key = fromHref ? morphKey(fromHref) : ""
  const owner = React.useRef<string | null>(null)
  const value = React.useMemo(() => (key ? { key, owner } : null), [key])
  return <MorphScopeContext.Provider value={value}>{children}</MorphScopeContext.Provider>
}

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

export function HereMorph({ part, children }: { part: MorphPartName; children: ReactNode }) {
  return (
    <MorphPart morphKey={useHereMorphKey()} part={part}>
      {children}
    </MorphPart>
  )
}
