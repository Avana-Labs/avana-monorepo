"use client"

import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react"

/**
 * The lowest point on screen an action's content may reach: the window's bottom less the desktop footer's room (the
 * page's own `scroll-padding-bottom`, globals.css), or the bottom of a scroll box around it (a phone sheet), whichever
 * is higher.
 */
export function usableBottom(element: HTMLElement): number {
  const root = document.documentElement
  let bottom = window.innerHeight - (Number.parseFloat(getComputedStyle(root).scrollPaddingBottom) || 0)
  for (let node = element.parentElement; node && node !== document.body && node !== root; node = node.parentElement) {
    const style = getComputedStyle(node)
    if (style.overflowY !== "auto" && style.overflowY !== "scroll") continue
    bottom = Math.min(bottom, node.getBoundingClientRect().bottom - (Number.parseFloat(style.paddingBottom) || 0))
  }
  return bottom
}

/** How far `element` runs past the usable bottom of its screen, in px (0 or less when it fits). */
export function overflowPastScreen(element: HTMLElement): number {
  return element.getBoundingClientRect().bottom - usableBottom(element)
}

/** A phone's address bar showing or hiding changes the height by less than this: it does not re-fit the review. */
const HEIGHT_STEP_PX = 120

let lastWidth = -1
let lastHeight = -1
let snapshot = ""
function viewportSnapshot(): string {
  const width = window.innerWidth
  const height = window.innerHeight
  if (width !== lastWidth || Math.abs(height - lastHeight) >= HEIGHT_STEP_PX) {
    lastWidth = width
    lastHeight = height
    snapshot = `${width}x${height}`
  }
  return snapshot
}
function subscribeViewport(onChange: () => void) {
  window.addEventListener("resize", onChange)
  return () => window.removeEventListener("resize", onChange)
}

/** The attribute that marks the whole of what must fit on screen (a review or a receipt, title to buttons). */
export const FIT_ROOT_ATTRIBUTE = "data-action-fit"

/**
 * How far a stage's content runs past its room, in px: on a phone, past the top of the buttons held at the bottom of
 * the screen; on a computer, how far the buttons themselves run past the bottom of the screen.
 */
function overflowPastButtons(root: HTMLElement): { over: number; pinned: boolean } {
  const buttons = root.querySelector<HTMLElement>('[data-testid="action-footer"]')
  if (!buttons) return { over: overflowPastScreen(root), pinned: false }
  const { position } = getComputedStyle(buttons)
  const content = buttons.previousElementSibling
  if (!content || (position !== "fixed" && position !== "sticky")) return { over: overflowPastScreen(buttons), pinned: false }
  // The page's own scroll does not make room: the content is measured where it starts.
  const scrolled = position === "fixed" ? window.scrollY : 0
  return { over: content.getBoundingClientRect().bottom + scrolled - buttons.getBoundingClientRect().top, pinned: true }
}

/**
 * The fold step (`foldLongList`) at which the stage around the returned `ref` (its `[data-action-fit]` ancestor) fits
 * above its buttons: measured, never guessed. A new list (`key`) or window size starts again at 0; a layout effect
 * measures each render before it paints and takes one row away while the stage still runs over. While `paused` (the
 * reader opened "Show more") it holds. Over buttons held at the bottom of the screen it may fold further, to
 * `pinnedMaxStep`: there a row past them is a hidden row. A list outside such a stage never folds by room.
 */
export function useRoomForRows<T extends HTMLElement>(
  key: string,
  { maxStep, pinnedMaxStep = maxStep, paused = false }: { maxStep: number; pinnedMaxStep?: number; paused?: boolean },
) {
  const ref = useRef<T>(null)
  const viewport = useSyncExternalStore(subscribeViewport, viewportSnapshot, () => "")
  const measureKey = `${viewport}#${key}`
  const [fit, setFit] = useState<{ key: string; step: number; settled: boolean } | null>(null)
  const current = fit && (fit.key === measureKey || paused) ? fit : { key: measureKey, step: 0, settled: false }
  const needsFold = (element: HTMLElement) => {
    const { over, pinned } = overflowPastButtons(element)
    return over > 0.5 && current.step < (pinned ? pinnedMaxStep : maxStep)
  }
  const root = () => ref.current?.closest<HTMLElement>(`[${FIT_ROOT_ATTRIBUTE}]`) ?? null
  useLayoutEffect(() => {
    const element = root()
    if (current.settled || paused || !element) return
    const over = needsFold(element)
    setFit({ key: measureKey, step: over ? current.step + 1 : current.step, settled: !over })
  })
  const watching = current.settled && !paused && current.step < pinnedMaxStep
  useLayoutEffect(() => {
    const element = root()
    if (!watching || !element || typeof ResizeObserver === "undefined") return undefined
    const observer = new ResizeObserver(() => {
      if (needsFold(element)) setFit({ key: measureKey, step: current.step, settled: false })
    })
    observer.observe(element)
    return () => observer.disconnect()
    // `root` reads the ref only; `current.step` is part of the state that `watching` and `measureKey` follow.
  }, [watching, measureKey, current.step])
  return { ref, step: Math.min(current.step, pinnedMaxStep) }
}
