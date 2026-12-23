"use client"

import { useSyncExternalStore } from "react"
import type { Digest } from "@/app/components/site-chrome/notification-digest"

/**
 * The notifications brief's two Portfolio figures, read from the Portfolio's own positions: what the wallet's deposits
 * and loops earn in a day at their rates, and its best paying position. The Sandbox engine's digest priced loops from
 * its old Multiply catalog, so the drawer read "AAVE / GHO is your best performer at 9.39% APY" and "earned about
 * $34.29" while the Loop tab showed AAVE/GHO at 25.59%, ETH/GHO at 44.79%, and the positions earned about $165 a day.
 */
export type PortfolioBrief = {
  /** USD a day at today's rates; null with no deposit or loop. */
  earnedUsd: number | null
  best: { subject: string; apyPct: number; href: string } | null
}

export type BriefSupply = { subject: string; valueUsd: number; apyPct: number; href: string }
export type BriefLoop = { subject: string; equityUsd: number; netApyPct: number; href: string }

/** A day's earnings and the best performer, as the engine's digest counts them, from the Portfolio's figures. */
export function portfolioBrief(supplies: readonly BriefSupply[], loops: readonly BriefLoop[]): PortfolioBrief {
  const usable = (rate: number) => Number.isFinite(rate)
  const liveSupplies = supplies.filter((s) => s.valueUsd > 0 && usable(s.apyPct))
  const liveLoops = loops.filter((l) => l.equityUsd > 0 && usable(l.netApyPct))
  const earned =
    liveSupplies.reduce((sum, s) => sum + (s.valueUsd * s.apyPct) / 100, 0) / 365 +
    liveLoops.reduce((sum, l) => sum + (l.equityUsd * Math.max(0, l.netApyPct)) / 100, 0) / 365
  const performers = [
    ...liveSupplies.map((s) => ({ subject: s.subject, apyPct: s.apyPct, href: s.href })),
    ...liveLoops.map((l) => ({ subject: l.subject, apyPct: l.netApyPct, href: l.href })),
  ]
  const best = performers.sort((a, b) => b.apyPct - a.apyPct)[0] ?? null
  return { earnedUsd: liveSupplies.length + liveLoops.length > 0 ? earned : null, best }
}

/** The digest with its brief's earnings and best performer replaced by the Portfolio's. */
export function withPortfolioBrief(digest: Digest, brief: PortfolioBrief): Digest {
  return {
    ...digest,
    brief: {
      ...digest.brief,
      earnedUsd: brief.earnedUsd,
      best: brief.best,
    },
  }
}

/**
 * What the drawer reads: null where no Portfolio publishes its figures (a chain's digest already reads them from the
 * same positions), "pending" while they load, then the brief.
 */
export type PublishedBrief = PortfolioBrief | "pending" | null

let published: PublishedBrief = null
const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function publishPortfolioBrief(next: PublishedBrief) {
  published = next
  for (const listener of [...listeners]) listener()
}

/** The brief the Sandbox's sessions published for the header's drawer, which sits above them. */
export function usePublishedPortfolioBrief(): PublishedBrief {
  return useSyncExternalStore(
    subscribe,
    () => published,
    () => null,
  )
}
