"use client"

import { useEffect, useState } from "react"
import type { WalletStep } from "@/app/lib/routers/wallet-steps"
import type { SwapQuote } from "./quote-types"

/**
 * The wallet prompts of the quote on screen, for the processing card's rows and the network cost: read once per quote,
 * undefined until read (and for a session that cannot plan them, the Sandbox's).
 */
export function useSwapWalletSteps(
  session: { planWalletSteps?: (quote: SwapQuote) => Promise<WalletStep[] | null> },
  quote: SwapQuote | null | undefined,
): WalletStep[] | undefined {
  const [planned, setPlanned] = useState<{ quoteId: string; steps: WalletStep[] } | null>(null)
  const plan = session.planWalletSteps
  useEffect(() => {
    if (!quote || !plan) return
    let cancelled = false
    void plan(quote).then((steps) => {
      if (!cancelled && steps) setPlanned({ quoteId: quote.id, steps })
    })
    return () => {
      cancelled = true
    }
  }, [plan, quote])
  return planned && quote && planned.quoteId === quote.id ? planned.steps : undefined
}
