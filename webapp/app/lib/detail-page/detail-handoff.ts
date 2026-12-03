/**
 * The detail pages' hand-over (T3): what a list row already shows about a market (its title, symbol, token icons and
 * headline figure), kept per detail page so that page's loading shell draws them in their final boxes on its first
 * paint instead of grey bars. A row writes its page's entry when it is pressed or clicked, before the navigation
 * starts (morph.tsx, `useMorphSource`); a detail page that no row opened writes its own, for its next visit. Entries
 * live in memory for the tab's life, keyed by the detail page's path (`morphKey`).
 */

export type DetailHandoffIcon = { url?: string | null; label: string; textClass?: string }

export type DetailHandoff = {
  /** The detail page's path. */
  href: string
  title: string
  /** The symbol after a single asset's title. */
  subtitle?: string
  /** The token icons: one for an asset, two for a pair. */
  icons: DetailHandoffIcon[]
  /** The row's headline figure (TVL or deposits), drawn in the hero figure's box. */
  figure?: string
}

/** Enough for every row a session presses; the oldest entry goes first. */
export const DETAIL_HANDOFF_LIMIT = 64

const entries = new Map<string, DetailHandoff>()

/**
 * Keeps `entry` as the hand-over of the page under `key`. A row's press replaces what was there; a page that writes
 * its own (`replace: false`) leaves a row's entry in place.
 */
export function writeDetailHandoff(key: string, entry: DetailHandoff, { replace = true }: { replace?: boolean } = {}) {
  if (!key) return
  if (!replace && entries.has(key)) return
  // Re-inserted, so the entry counts as the newest.
  entries.delete(key)
  entries.set(key, {
    href: entry.href,
    title: entry.title,
    subtitle: entry.subtitle,
    icons: entry.icons.map((icon) => ({ ...icon })),
    figure: entry.figure,
  })
  while (entries.size > DETAIL_HANDOFF_LIMIT) {
    const oldest = entries.keys().next()
    if (oldest.done) break
    entries.delete(oldest.value)
  }
}

/** The hand-over of the page under `key`, or null when no row or visit left one. */
export function readDetailHandoff(key: string): DetailHandoff | null {
  return entries.get(key) ?? null
}

/** Drops every entry (tests). */
export function clearDetailHandoffs() {
  entries.clear()
}
