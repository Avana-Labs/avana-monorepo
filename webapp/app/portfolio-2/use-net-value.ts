"use client"

import { createElement, useEffect, useSyncExternalStore } from "react"
import dynamic from "next/dynamic"
import { useDashboardPortfolioSummary } from "@/app/dashboard/use-dashboard-portfolio-summary"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import { useUmbrellaStakes } from "@/app/lib/umbrella/use-umbrella-stakes"
import { useLoopsOutsideEquity } from "./use-loops-outside-equity"

export type PortfolioNetValue = {
  netValueUsd: number
  ready: boolean
}

/** Never add these parts by hand. */
export function usePortfolioNetValue(walletId: string | null | undefined): PortfolioNetValue {
  const summary = useDashboardPortfolioSummary(walletId ?? undefined)
  const sandbox = useIsSandbox()
  const handed = useSyncExternalStore(subscribe, () => published, () => null)
  const direct = useBesideSummaryUsd(walletId)
  const beside = sandbox && handed ? handed : direct
  return { netValueUsd: summary.netValueUsd + beside.usd, ready: summary.ready && beside.loaded }
}

type BesideSummary = { usd: number; loaded: boolean }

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

const PortfolioBriefPublisher = dynamic(() => import("./portfolio-brief-publisher"), { ssr: false })

export function SandboxNetValuePublisher({ walletId }: { walletId: string }) {
  const { usd, loaded } = useBesideSummaryUsd(walletId)
  useEffect(() => {
    published = { usd, loaded }
    for (const listener of [...listeners]) listener()
  }, [loaded, usd])
  return createElement(PortfolioBriefPublisher)
}
