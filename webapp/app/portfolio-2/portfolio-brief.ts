"use client"

import { useSyncExternalStore } from "react"
import type { Digest } from "@/app/components/site-chrome/notification-digest"

export type PortfolioBrief = {
  earnedUsd: number | null
  best: { subject: string; apyPct: number; href: string } | null
}

/** `earnedUsd`: what the deposit has earned in all, as Portfolio's Total earnings counts it. */
export type BriefSupply = { subject: string; valueUsd: number; apyPct: number; href: string; earnedUsd?: number }
export type BriefLoop = { subject: string; equityUsd: number; netApyPct: number; href: string }

export function portfolioBrief(supplies: readonly BriefSupply[], loops: readonly BriefLoop[]): PortfolioBrief {
  const usable = (rate: number) => Number.isFinite(rate)
  const liveSupplies = supplies.filter((s) => s.valueUsd > 0 && usable(s.apyPct))
  const liveLoops = loops.filter((l) => l.equityUsd > 0 && usable(l.netApyPct))
  // "Earned in the last 24 hours" counts what Total earnings counts: a day of each Earn deposit's rate, never more than
  // the deposit has earned in all, so the day is never more than the total. Loops still name the best performer.
  const earned = liveSupplies.reduce((sum, s) => {
    const day = (s.valueUsd * s.apyPct) / 100 / 365
    return sum + (s.earnedUsd !== undefined && Number.isFinite(s.earnedUsd) ? Math.min(day, Math.max(0, s.earnedUsd)) : day)
  }, 0)
  const performers = [
    ...liveSupplies.map((s) => ({ subject: s.subject, apyPct: s.apyPct, href: s.href })),
    ...liveLoops.map((l) => ({ subject: l.subject, apyPct: l.netApyPct, href: l.href })),
  ]
  const best = performers.sort((a, b) => b.apyPct - a.apyPct)[0] ?? null
  return { earnedUsd: liveSupplies.length > 0 ? earned : null, best }
}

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

export function usePublishedPortfolioBrief(): PublishedBrief {
  return useSyncExternalStore(
    subscribe,
    () => published,
    () => null,
  )
}
