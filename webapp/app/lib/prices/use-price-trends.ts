"use client"

import { useEffect, useState } from "react"
import { FIXED_PRICES_USD } from "@sandbox/app/lib/prices/price-aliases"
import { priceKey } from "./format"

export type PriceTrends = Readonly<Record<string, readonly number[]>>

const KEEP_MS = 10 * 60 * 1000
const NONE: PriceTrends = {}
let kept: { at: number; trends: PriceTrends } | null = null
let reading: Promise<PriceTrends> | null = null

function readTrends(): Promise<PriceTrends> {
  if (kept && Date.now() - kept.at < KEEP_MS) return Promise.resolve(kept.trends)
  reading ??= fetch("/api/price-trends")
    .then((res) => (res.ok ? (res.json() as Promise<PriceTrends>) : Promise.reject(new Error("unavailable"))))
    .then((trends) => {
      kept = { at: Date.now(), trends }
      return trends
    })
    .catch(() => kept?.trends ?? NONE)
    .finally(() => {
      reading = null
    })
  return reading
}

export function usePriceTrends(open: boolean): PriceTrends | undefined {
  const [trends, setTrends] = useState<PriceTrends | undefined>(undefined)
  useEffect(() => {
    if (!open) return undefined
    let live = true
    void readTrends().then((next) => {
      if (live) setTrends(next)
    })
    return () => {
      live = false
    }
  }, [open])
  return trends
}

/** One token's line and its change in percent, ending on the live price. */
export function priceTrendOf(
  trends: PriceTrends | undefined,
  symbol: string,
  livePrice: number | undefined,
): { points: number[]; changePct: number } | null {
  const series = trends?.[priceKey(symbol)] ?? []
  if (series.length < 2) return null
  const fixed = FIXED_PRICES_USD.has(priceKey(symbol))
  const live = !fixed && livePrice !== undefined && Number.isFinite(livePrice) && livePrice > 0 ? [livePrice] : []
  // The day's change is the market series' own: Avana's oracle price against a market price of 24 hours ago measured the gap between two sources (WBTC read +5.01% on a day of +4.37%).
  return { points: [...series, ...live], changePct: (series[series.length - 1]! / series[0]! - 1) * 100 }
}
