"use client"

import { useEffect, useRef } from "react"

/** The 48px header and the 40px under it: where the rail's top stops on desktop (P1b). */
export const RAIL_TOP_PX = 88
/** The fixed 32px footer and 16px above it: where the bottom of a rail taller than the screen stops. */
export const RAIL_BOTTOM_GAP_PX = 48

/**
 * The rail's sticky insets in px (P30) on a screen `viewport` px tall, for a rail `rail` px tall. A rail that fits
 * between the header and the footer sticks 88px from the top, as before. A taller one sticks only once its bottom is
 * 48px above the screen's bottom, so its `top` is the screen less the rail and that gap. `bottom` stops its top 88px
 * from the top when a scroll up brings it back.
 */
export function railStickyInsets(viewport: number, rail: number): { top: number; bottom: number } {
  return {
    top: Math.min(RAIL_TOP_PX, viewport - RAIL_BOTTOM_GAP_PX - rail),
    bottom: viewport - RAIL_TOP_PX - rail,
  }
}

/**
 * Sticks Portfolio 2's rail like X's sidebar (P30). Put `ref` on the sticky element (RAIL_STICKY_CLASS); its parent is
 * its column, which holds the spacer above it and the trailer under it (RAIL_SPACER_CLASS, RAIL_TRAILER_CLASS). The
 * rail's height and the screen's set its insets (`--rail-top`, `--rail-bottom`); until measured, as on the server, it
 * sticks 88px from the top. The spacer (`--rail-offset`) holds the rail's place in the column at where it is drawn:
 * set when the scroll turns, and on each scroll up, so the rail moves down with the page until its top is 88px down,
 * sticks there, and is back at the column's top, the spacer at 0, when the page is. The spacer, not a margin on the
 * rail: a sticky box's own margins narrow the room it may move in, which left the rail stranded low. Scroll events come
 * once a frame, and a scroll up only reads the drawn rail then writes a changed spacer, so nothing thrashes. Positions
 * change only with the scroll, so nothing animates under reduced motion either.
 */
export function useStickyRail<T extends HTMLElement>() {
  const ref = useRef<T | null>(null)
  useEffect(() => {
    const rail = ref.current
    const column = rail?.parentElement
    if (!rail || !column || typeof ResizeObserver === "undefined") return
    // The column carries the values, so the spacer and the trailer read them too. Writes only a changed value.
    const set = (name: string, px: number) => {
      if (column.style.getPropertyValue(name) !== `${px}px`) column.style.setProperty(name, `${px}px`)
    }
    const anchor = () => {
      const offset = rail.getBoundingClientRect().top - column.getBoundingClientRect().top
      set("--rail-offset", Math.min(Math.max(offset, 0), Math.max(column.clientHeight - rail.offsetHeight, 0)))
    }
    const measure = () => {
      const { top, bottom } = railStickyInsets(document.documentElement.clientHeight, rail.offsetHeight)
      set("--rail-top", top)
      set("--rail-bottom", bottom)
      anchor()
    }
    let lastY = window.scrollY
    let lastDirection = 0
    const onScroll = () => {
      const direction = Math.sign(window.scrollY - lastY)
      lastY = window.scrollY
      if (direction === 0 || (direction === lastDirection && direction > 0)) return
      lastDirection = direction
      anchor()
    }
    const observer = new ResizeObserver(measure)
    observer.observe(rail)
    observer.observe(column)
    window.addEventListener("scroll", onScroll, { passive: true })
    window.addEventListener("resize", measure)
    return () => {
      observer.disconnect()
      window.removeEventListener("scroll", onScroll)
      window.removeEventListener("resize", measure)
    }
  }, [])
  return ref
}
