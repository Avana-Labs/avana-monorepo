/** Entries live in memory for the tab's life, keyed by the detail page's path (`morphKey`). */

import type { HeroContract } from "@/app/lib/detail-page/hero-contract"

export type DetailHandoffIcon = { url?: string | null; label: string; textClass?: string }

export type DetailHandoffIdentity = {
  chainLabel: string
  venueLabel?: string | null
  meta?: readonly string[]
  contract?: HeroContract | null
}

export type DetailHandoff = {
  href: string
  title: string
  subtitle?: string
  icons: DetailHandoffIcon[]
  figure?: string
  figureUsd?: number
  /**
   * The identity row's chips: a row gives the network and the venue or facts; the contract (`undefined` when not
   * known) comes from the page's own visit, as only the page reads it.
   */
  identity?: DetailHandoffIdentity
}

/** Enough for every row a session presses; the oldest entry goes first. */
export const DETAIL_HANDOFF_LIMIT = 64

const entries = new Map<string, DetailHandoff>()

export function writeDetailHandoff(key: string, entry: DetailHandoff, { replace = true }: { replace?: boolean } = {}) {
  if (!key) return
  const previous = entries.get(key)
  if (!replace && previous) return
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

export function writeDetailHandoffIdentity(key: string, identity: DetailHandoffIdentity) {
  const entry = entries.get(key)
  if (entry) entry.identity = copyIdentity(identity)
}

export function readDetailHandoff(key: string): DetailHandoff | null {
  return entries.get(key) ?? null
}

export function clearDetailHandoffs() {
  entries.clear()
}
