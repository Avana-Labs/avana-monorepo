/**
 * The detail pages' hand-over (T3): what a list row already shows about a market (its title, symbol, token icons and
 * headline figure), kept per detail page so that page's loading shell draws them in their final boxes on its first
 * paint instead of grey bars. A row writes its page's entry when it is pressed or clicked, before the navigation
 * starts (morph.tsx, `useMorphSource`); a detail page that no row opened writes its own, for its next visit. Entries
 * live in memory for the tab's life, keyed by the detail page's path (`morphKey`).
 */

import type { HeroContract } from "@/app/lib/detail-page/hero-contract"

export type DetailHandoffIcon = { url?: string | null; label: string; textClass?: string }

/** The identity row's chips as the page draws them (HeroContractLine's props): network, venue or facts, and address. */
export type DetailHandoffIdentity = {
  chainLabel: string
  venueLabel?: string | null
  meta?: readonly string[]
  contract?: HeroContract | null
}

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
  /** The same figure as a number (USD), for the shell to format with the page's own formatter (T4). */
  figureUsd?: number
  /**
   * The identity row's chips (T4): a row gives the network and the venue or facts; the contract (`undefined` when not
   * known) comes from the page's own visit, as only the page reads it.
   */
  identity?: DetailHandoffIdentity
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
  const previous = entries.get(key)
  if (!replace && previous) return
  // Re-inserted, so the entry counts as the newest. A row's press keeps what the page left that the row does not know.
  const identity = entry.identity
    ? {
        ...entry.identity,
        contract: entry.identity.contract !== undefined ? entry.identity.contract : previous?.identity?.contract,
      }
    : previous?.identity
  entries.delete(key)
  entries.set(key, {
    href: entry.href,
    title: entry.title,
    subtitle: entry.subtitle,
    icons: entry.icons.map((icon) => ({ ...icon })),
    figure: entry.figure,
    ...(entry.figureUsd !== undefined ? { figureUsd: entry.figureUsd } : {}),
    ...(identity ? { identity: copyIdentity(identity) } : {}),
  })
  while (entries.size > DETAIL_HANDOFF_LIMIT) {
    const oldest = entries.keys().next()
    if (oldest.done) break
    entries.delete(oldest.value)
  }
}

function copyIdentity(identity: DetailHandoffIdentity): DetailHandoffIdentity {
  return {
    chainLabel: identity.chainLabel,
    venueLabel: identity.venueLabel,
    ...(identity.meta ? { meta: [...identity.meta] } : {}),
    contract: identity.contract ? { ...identity.contract } : identity.contract,
  }
}

/** The page's own chips for its next loading shell (T4): always the page's, over whatever was there. */
export function writeDetailHandoffIdentity(key: string, identity: DetailHandoffIdentity) {
  const entry = entries.get(key)
  if (entry) entry.identity = copyIdentity(identity)
}

/** The hand-over of the page under `key`, or null when no row or visit left one. */
export function readDetailHandoff(key: string): DetailHandoff | null {
  return entries.get(key) ?? null
}

/** Drops every entry (tests). */
export function clearDetailHandoffs() {
  entries.clear()
}
