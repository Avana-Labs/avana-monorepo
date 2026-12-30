"use client"

import { useMemo, type ReactNode } from "react"
import { withLendMarketRates } from "@/app/lib/lend-system/own-deposits"
import type { LendMarket } from "@/app/lib/lend-system/model/types"
import { useSandboxPage } from "@/app/lib/network-mode/client"
import { SandboxLendFiguresReader, useSandboxLendFigures } from "@/app/lib/sandbox-mode/sandbox-own-deposits"

const NO_MARKETS: Readonly<Record<string, LendMarket>> = {}

/**
 * The Lend markets at the rates the Earn page shows. A Sandbox session starts from the catalog's rates until its
 * snapshots answer, so in Sandbox the rates are the Earn page's own (the tab's last answer, then the live one) and
 * `ratesKnown` is false until either is in: a rate is then not shown rather than a wrong one. Mount `reader`.
 */
export function useEarnRates(markets: Readonly<Record<string, LendMarket>> | undefined): {
  markets: Readonly<Record<string, LendMarket>>
  ratesKnown: boolean
  reader: ReactNode
} {
  const sandbox = useSandboxPage()
  const [figures, setFigures] = useSandboxLendFigures(sandbox)
  const rates = figures.rates
  const shown = useMemo(
    () => (sandbox ? withLendMarketRates(markets ?? NO_MARKETS, rates) : (markets ?? NO_MARKETS)),
    [markets, rates, sandbox],
  )
  return {
    markets: shown,
    ratesKnown: !sandbox || rates.size > 0,
    reader: sandbox ? <SandboxLendFiguresReader onChange={setFigures} /> : null,
  }
}
