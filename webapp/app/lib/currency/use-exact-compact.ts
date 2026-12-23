"use client"

import { useCallback } from "react"
import { convertFromUsd, formatNumber } from "./format"
import { useCurrency } from "./use-currency"

/**
 * "$4.97M": a compact figure with two decimals, as the detail pages' headline figures read, in the Preferences
 * currency (Josue, 22 Dec: tables and statistics show the pages' own figures, never rounded to "$5.0M").
 */
export function useExactCompact(): (usd: number) => string {
  const { ctx } = useCurrency()
  return useCallback(
    (usd: number) => {
      const value = convertFromUsd(usd, ctx)
      const abs = Math.abs(value)
      const sign = value < 0 ? "-" : ""
      const two = (n: number) => formatNumber(n, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      if (abs >= 1e9) return `${sign}${ctx.symbol}${two(abs / 1e9)}B`
      if (abs >= 1e6) return `${sign}${ctx.symbol}${two(abs / 1e6)}M`
      if (abs >= 1e3) return `${sign}${ctx.symbol}${two(abs / 1e3)}K`
      return `${sign}${ctx.symbol}${two(abs)}`
    },
    [ctx],
  )
}
