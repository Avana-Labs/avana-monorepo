"use client"

import { useMemo } from "react"
import { useOptionalLocaleDisplayPreferences } from "@/app/components/display-preferences"
import { setActiveLocale } from "@/app/lib/currency/active-rate"
import {
  convertFromUsd,
  currencyContext,
  formatCompactCurrency,
  formatExactCurrency,
  formatPriceCurrency,
  type CurrencyContext,
} from "@/app/lib/currency/format"
import { useCompactNumbers } from "@/app/lib/settings/app-settings"

type CurrencyFormatter = {
  ctx: CurrencyContext
  compact: (usd: number) => string
  /** USD → active currency, exact with decimals. */
  exact: (usd: number) => string
  /** USD → active currency for a headline stat, with cents ("$299,448.12"). */
  summary: (usd: number) => string
  /** USD → active currency, per-unit price with adaptive precision (amount × price reconciles). */
  price: (usd: number) => string
  convert: (usd: number) => number
  isUsd: boolean
}

/** Currency formatter bound to the header switcher. All computation stays in USD (oracle prices are USD); conversion happens only at the display layer. */
export function useCurrency(): CurrencyFormatter {
  const preferences = useOptionalLocaleDisplayPreferences()
  const currency = preferences?.currency ?? "USD"
  if (typeof window === "undefined" && preferences) setActiveLocale(preferences.language)
  const compactNumbers = useCompactNumbers()
  const ratesVersion = preferences?.ratesVersion ?? 0
  return useMemo(() => {
    const ctx = { ...currencyContext(currency), compactNumbers }
    return {
      ctx,
      compact: (usd: number) => formatCompactCurrency(usd, ctx),
      exact: (usd: number) => formatExactCurrency(usd, ctx),
      // Cents at every size, as the hero and every other dollar figure ("$300,106.80", never "$300,107").
      summary: (usd: number) => formatExactCurrency(usd, ctx),
      price: (usd: number) => formatPriceCurrency(usd, ctx),
      convert: (usd: number) => convertFromUsd(usd, ctx),
      isUsd: currency === "USD",
    }
  }, [compactNumbers, currency, ratesVersion])
}
