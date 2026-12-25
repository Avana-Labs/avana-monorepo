"use client"

import { useCallback, useEffect, useRef, useState } from "react"

/** How far a scroll rail's edge fade reaches; a chip brought into view stops clear of it. */
export const RAIL_FADE_PX = 32

export type RailFade = "none" | "left" | "right" | "both"

export const RAIL_FADE_CLASS = {
  sm: "max-sm:data-[fade=left]:[mask-image:linear-gradient(to_right,transparent,black_32px)] max-sm:data-[fade=right]:[mask-image:linear-gradient(to_left,transparent,black_32px)] max-sm:data-[fade=both]:[mask-image:linear-gradient(to_right,transparent,black_32px,black_calc(100%-32px),transparent)]",
  lg: "max-lg:data-[fade=left]:[mask-image:linear-gradient(to_right,transparent,black_32px)] max-lg:data-[fade=right]:[mask-image:linear-gradient(to_left,transparent,black_32px)] max-lg:data-[fade=both]:[mask-image:linear-gradient(to_right,transparent,black_32px,black_calc(100%-32px),transparent)]",
} as const

/** A rail scrolls 0 → max from the left in LTR, and 0 → -max from the right in RTL (its start is the right edge). */
export function railFade(rail: HTMLElement): RailFade {
  const max = rail.scrollWidth - rail.clientWidth
  if (max <= 1) return "none"
  const rtl = typeof getComputedStyle === "function" && getComputedStyle(rail).direction === "rtl"
  const fromLeft = rtl ? max + rail.scrollLeft : rail.scrollLeft
  const left = fromLeft > 1
  const right = fromLeft < max - 1
  if (left && right) return "both"
  if (left) return "left"
  return right ? "right" : "none"
}

export function revealChip(rail: HTMLElement, chip: HTMLElement, behavior: ScrollBehavior = "smooth") {
  if (rail.scrollWidth - rail.clientWidth <= 1) return
  const box = rail.getBoundingClientRect()
  const rect = chip.getBoundingClientRect()
  const delta =
    rect.left < box.left + RAIL_FADE_PX
      ? rect.left - (box.left + RAIL_FADE_PX)
      : rect.right > box.right - RAIL_FADE_PX
        ? rect.right - (box.right - RAIL_FADE_PX)
        : 0
  if (Math.abs(delta) < 1) return
  if (typeof rail.scrollBy === "function") rail.scrollBy({ left: delta, behavior })
  else rail.scrollLeft += delta
}

function chipOf(rail: HTMLElement, target: EventTarget | null): HTMLElement | null {
  let node = target instanceof HTMLElement ? target : null
  while (node && node.parentElement !== rail) node = node.parentElement
  return node
}

export function useRailFade<T extends HTMLElement>({
  activeKey,
  activeSelector,
}: { activeKey?: unknown; activeSelector?: string } = {}) {
  const ref = useRef<T | null>(null)
  const [fade, setFade] = useState<RailFade>("right")

  const measure = useCallback(() => {
    const rail = ref.current
    if (!rail) return
    const next = railFade(rail)
    setFade((current) => (current === next ? current : next))
  }, [])

  useEffect(() => {
    const rail = ref.current
    if (!rail) return
    measure()
    const reveal = (event: FocusEvent) => {
      const chip = chipOf(rail, event.target)
      if (chip) revealChip(rail, chip)
    }
    rail.addEventListener("scroll", measure, { passive: true })
    rail.addEventListener("focusin", reveal)
    const resizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure)
    resizes?.observe(rail)
    const mutations = typeof MutationObserver === "undefined" ? null : new MutationObserver(measure)
    mutations?.observe(rail, { childList: true, subtree: true, characterData: true })
    return () => {
      rail.removeEventListener("scroll", measure)
      rail.removeEventListener("focusin", reveal)
      resizes?.disconnect()
      mutations?.disconnect()
    }
  }, [measure])

  const revealed = useRef(false)
  useEffect(() => {
    const rail = ref.current
    if (!rail || !activeSelector) return
    const chip = rail.querySelector<HTMLElement>(activeSelector)
    if (chip) revealChip(rail, chip, revealed.current ? "smooth" : "auto")
    revealed.current = true
  }, [activeKey, activeSelector])

  return { ref, fade }
}
