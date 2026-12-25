import { useMemo, useRef, type MutableRefObject } from "react"
import { anyOverlayOpen } from "./one-overlay"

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

/** `outside`: the button of a panel that draws no trigger of its own. */
export function useHeaderEndAnchor(outside?: MutableRefObject<HTMLButtonElement | null>): {
  trigger: MutableRefObject<HTMLButtonElement | null>
  anchor: { current: { getBoundingClientRect: () => DOMRect } }
  contentProps: {
    onInteractOutside: (event: Event) => void
    onCloseAutoFocus: (event: Event) => void
  }
} {
  const own = useRef<HTMLButtonElement | null>(null)
  const trigger = outside ?? own
  const anchor = useMemo(() => ({ current: { getBoundingClientRect: () => headerEndRect(trigger.current) } }), [trigger])
  const contentProps = useMemo(
    () => ({
      onInteractOutside: (event: Event) => {
        if (event.target instanceof Node && trigger.current?.contains(event.target)) event.preventDefault()
      },
      onCloseAutoFocus: (event: Event) => {
        event.preventDefault()
        if (!anyOverlayOpen()) trigger.current?.focus()
      },
    }),
    [trigger],
  )
  return { trigger, anchor, contentProps }
}
