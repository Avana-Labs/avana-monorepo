"use client"

import { useSyncExternalStore } from "react"
import type { Digest, DigestItem } from "@/app/components/site-chrome/notification-digest"

/**
 * The Portfolio's own figures, read inside the page's sessions (the account panel's reader) and handed to the
 * header's notifications, which sit outside them: its net value and each borrow position's pair and health factor,
 * keyed by the position's page.
 */
export type AccountFigures = {
  wallet: string
  netValueUsd?: number
  positions?: readonly { href: string; subject: string; healthFactor: number | null }[]
}

let figures: AccountFigures | null = null
const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function publishAccountFigures(next: AccountFigures | null): void {
  figures = next
  for (const listener of [...listeners]) listener()
}

export function useAccountFigures(): AccountFigures | null {
  return useSyncExternalStore(
    subscribe,
    () => figures,
    () => null,
  )
}

/**
 * The digest as the Portfolio states it: the net value the Portfolio shows, its change over the same day (from the
 * digest's own value a day ago), and each position under the Portfolio's pair name and health factor.
 */
export function withAccountFigures(digest: Digest, wallet: string | null, account: AccountFigures | null): Digest {
  if (!account || !wallet || account.wallet.toLowerCase() !== wallet.toLowerCase()) return digest
  const { brief } = digest
  const total = account.netValueUsd
  const dayAgo = brief.netValueUsd !== null && brief.changeUsd !== null ? brief.netValueUsd - brief.changeUsd : null
  const shown = new Map((account.positions ?? []).map((position) => [position.href, position]))
  const position = (item: DigestItem): DigestItem => {
    const own = item.positionKey ? shown.get(item.href) : undefined
    if (!own) return item
    return { ...item, subject: own.subject, healthFactor: own.healthFactor ?? item.healthFactor ?? null }
  }
  return {
    ...digest,
    brief:
      total !== undefined && Number.isFinite(total)
        ? { ...brief, netValueUsd: total, changeUsd: dayAgo === null ? brief.changeUsd : total - dayAgo }
        : brief,
    needs: digest.needs.map(position),
    watch: digest.watch.map(position),
  }
}
