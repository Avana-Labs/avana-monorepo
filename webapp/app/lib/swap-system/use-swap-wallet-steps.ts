"use client"

import { useEffect, useState, useSyncExternalStore } from "react"
import { batchRefusals, subscribeBatchRefusals } from "@/app/lib/routers/atomic-batch"
import type { WalletStep } from "@/app/lib/routers/wallet-steps"
import type { SwapQuote } from "./quote-types"

/**
 * The wallet prompts of the quote on screen, for the processing card's rows and the network cost: read once per quote,
 * undefined until read (and for a session that cannot plan them, the Sandbox's). A batch the wallet turned down plans
 * the quote again, so a retry shows the prompts that come instead of the one window.
 */
export function useSwapWalletSteps(
  session: { planWalletSteps?: (quote: SwapQuote) => Promise<WalletStep[] | null> },
  quote: SwapQuote | null | undefined,
): WalletStep[] | undefined {
  const [planned, setPlanned] = useState<{ quoteId: string; refusals: number; steps: WalletStep[] } | null>(null)
  const plan = session.planWalletSteps
  const refusals = useSyncExternalStore(subscribeBatchRefusals, batchRefusals, () => 0)
  useEffect(() => {
    if (!quote || !plan) return
    let cancelled = false
    void plan(quote).then((steps) => {
      if (!cancelled && steps) setPlanned({ quoteId: quote.id, refusals, steps })
    })
    return () => {
      cancelled = true
    }
  }, [plan, quote, refusals])
  return planned && quote && planned.quoteId === quote.id && planned.refusals === refusals ? planned.steps : undefined
}
