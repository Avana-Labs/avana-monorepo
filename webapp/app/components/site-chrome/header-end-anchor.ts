/**
 * Where a right-anchored header panel's corner sits (Settings, the wallet panels): the header's right edge (its last
 * control, the wallet), at the trigger's height. On a wide screen the panel then opens in the page's corner instead
 * of under its icon, so every such panel lines up on the same edge.
 */
export function headerEndRect(trigger: HTMLElement | null): DOMRect {
  const own = trigger?.getBoundingClientRect()
  const end = (trigger?.closest("[data-header-end]") ?? trigger)?.getBoundingClientRect()
  const right = end?.right ?? 0
  const top = own?.top ?? 0
  const height = own?.height ?? 0
  return {
    x: right,
    y: top,
    left: right,
    right,
    top,
    bottom: top + height,
    width: 0,
    height,
    toJSON: () => ({}),
  } as DOMRect
}
