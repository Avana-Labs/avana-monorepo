"use client"

import { Fragment, type ReactNode } from "react"
import { useLocaleDisplayPreferences } from "@/app/components/display-preferences"
import { noteDisplay } from "@/app/lib/action-system/use-kept-draft"
import { exchangeRateFor } from "@/app/lib/currency/rates"

/**
 * Shared market formatters read the active FX rate and the viewer's locale from a
 * module. Recreate only the rendered route when the currency or the language changes
 * so every table/detail recalculates, while the wallet and product sessions above
 * this boundary remain intact.
 */
export function CurrencyDisplayBoundary({ children }: { children: ReactNode }) {
  const { currency, language } = useLocaleDisplayPreferences()

  // Context updates still re-render this boundary when ratesVersion changes.
  // Only an effective conversion change needs to rebuild module-based tables:
  // repeated rates, other currencies, and all USD updates must preserve the page.
  // A language change rebuilds them too: a figure a table memoised, or a label a page model built, keeps the digits
  // of the language it was built in, so "$78.1K" stayed beside "$435,3M" after a switch to French (run 9).
  // An open action keeps its amount and market across the rebuild (`useKeptDraft`).
  const display = `${currency}:${exchangeRateFor(currency)}:${language}`
  noteDisplay(display)
  return <Fragment key={display}>{children}</Fragment>
}
