import { useMemo, useRef, type MutableRefObject } from "react"
import { anyOverlayOpen } from "./one-overlay"

/**
 * Where a right-anchored header panel's corner sits (Settings, the wallet panels): the header's right edge (its last
 * control, the wallet), at the trigger's height. On a wide screen the panel then opens in the page's corner instead
 * of under its icon, so every such panel lines up on the same edge. In Arabic the header is mirrored: its end is the
 * left edge, which the panel's `align="end"` lines up with there.
 */
export function headerEndRect(trigger: HTMLElement | null): DOMRect {
  const own = trigger?.getBoundingClientRect()
  const endElement = trigger?.closest("[data-header-end]") ?? trigger
  const end = endElement?.getBoundingClientRect()
  const rtl = endElement ? getComputedStyle(endElement).direction === "rtl" : false
  const edge = (rtl ? end?.left : end?.right) ?? 0
  const top = own?.top ?? 0
  const height = own?.height ?? 0
  return {
    x: edge,
    y: top,
    left: edge,
    right: edge,
    top,
    bottom: top + height,
    width: 0,
    height,
    toJSON: () => ({}),
  } as DOMRect
}

/**
 * What a header popover needs to open on the header's end edge: the trigger's ref, the virtual anchor for
 * `Popover.Anchor`, and the two content handlers that stand in for `Popover.Trigger`.
 *
 * The panels use a plain button as the trigger, not `Popover.Trigger`: that one wraps itself in Radix's own anchor on
 * its first render, and the wrapper re-attaches (React's strict-mode dev pass) after the virtual anchor was set. The
 * panel then anchors to a detached button at 0,0 and opens on the left edge of the page.
 */
export function useHeaderEndAnchor(): {
  trigger: MutableRefObject<HTMLButtonElement | null>
  anchor: { current: { getBoundingClientRect: () => DOMRect } }
  contentProps: {
    onInteractOutside: (event: Event) => void
    onCloseAutoFocus: (event: Event) => void
  }
} {
  const trigger = useRef<HTMLButtonElement | null>(null)
  const anchor = useMemo(() => ({ current: { getBoundingClientRect: () => headerEndRect(trigger.current) } }), [])
  const contentProps = useMemo(
    () => ({
      // A press on the trigger closes the panel through its own click, not twice (outside press, then the click).
      onInteractOutside: (event: Event) => {
        if (event.target instanceof Node && trigger.current?.contains(event.target)) event.preventDefault()
      },
      // Focus goes back to the trigger on close, as Popover.Trigger would do, unless another popup took over: the focus
      // move would close that one (one-overlay.ts).
      onCloseAutoFocus: (event: Event) => {
        event.preventDefault()
        if (!anyOverlayOpen()) trigger.current?.focus()
      },
    }),
    [],
  )
  return { trigger, anchor, contentProps }
}
