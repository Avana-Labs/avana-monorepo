"use client"

import { createElement, useEffect, useSyncExternalStore } from "react"
import dynamic from "next/dynamic"
import { useDashboardPortfolioSummary } from "@/app/dashboard/use-dashboard-portfolio-summary"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import { useUmbrellaStakes } from "@/app/lib/umbrella/use-umbrella-stakes"
import { useLoopsOutsideEquity } from "./use-loops-outside-equity"

export type PortfolioNetValue = {
  netValueUsd: number
  /** Whether every part has arrived. Before that the value is a partial sum: show a placeholder or the last full one. */
  ready: boolean
}

/**
 * The wallet's net value, the one figure every surface shows (SM-8, S7-124: Portfolio, the account sheet and Ask AI
 * read three different ones): the wallet's tokens and unpledged LPs, its deposits, its pledged LPs less their debt, its
 * Umbrella stakes, and the equity of loops no Borrow account holds (the Sandbox's). Never add these parts by hand.
 */
export function usePortfolioNetValue(walletId: string | null | undefined): PortfolioNetValue {
  const summary = useDashboardPortfolioSummary(walletId ?? undefined)
  const sandbox = useIsSandbox()
  const handed = useSyncExternalStore(subscribe, () => published, () => null)
  const direct = useBesideSummaryUsd(walletId)
  // The header sits above the Sandbox's own sessions, so there it reads the part they published; a page reads its own.
  const beside = sandbox && handed ? handed : direct
  return { netValueUsd: summary.netValueUsd + beside.usd, ready: summary.ready && beside.loaded }
}

type BesideSummary = { usd: number; loaded: boolean }

/** What the wallet holds beside the dashboard summary's parts: its Umbrella stakes and the loops outside Borrow. */
function useBesideSummaryUsd(walletId: string | null | undefined): BesideSummary {
  const umbrella = useUmbrellaStakes()
  const loops = useLoopsOutsideEquity(walletId)
  return { usd: umbrella.totalUsd + loops.usd, loaded: umbrella.loaded && loops.loaded }
}

let published: BesideSummary | null = null
const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/**
 * The notifications brief's figures from the Portfolio's own positions (portfolio-brief-publisher.tsx), loaded apart:
 * it reads the Earn and Loop tabs' data, which no other page needs at first paint.
 */
const PortfolioBriefPublisher = dynamic(() => import("./portfolio-brief-publisher"), { ssr: false })

/** Mounted inside the Sandbox's sessions: hands the header the parts it cannot read itself. */
export function SandboxNetValuePublisher({ walletId }: { walletId: string }) {
  const { usd, loaded } = useBesideSummaryUsd(walletId)
  useEffect(() => {
    published = { usd, loaded }
    for (const listener of [...listeners]) listener()
  }, [loaded, usd])
  return createElement(PortfolioBriefPublisher)
}
