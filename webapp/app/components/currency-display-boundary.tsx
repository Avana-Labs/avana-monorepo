"use client"

import { Fragment, type ReactNode } from "react"
import { useLocaleDisplayPreferences } from "@/app/components/display-preferences"
import { noteDisplay } from "@/app/lib/action-system/use-kept-draft"
import { exchangeRateFor } from "@/app/lib/currency/rates"

export function CurrencyDisplayBoundary({ children }: { children: ReactNode }) {
  const { currency, language } = useLocaleDisplayPreferences()

  // Only an effective conversion change needs to rebuild module-based tables: repeated rates, other currencies, and all USD updates must preserve the page.
  const display = `${currency}:${exchangeRateFor(currency)}:${language}`
  noteDisplay(display)
  return <Fragment key={display}>{children}</Fragment>
}
