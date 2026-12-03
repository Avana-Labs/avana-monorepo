"use client"

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react"
import { DetailActionTabs } from "@/app/components/detail-action-tabs"

type Symbols = readonly (string | null | undefined)[]
type ActionPageTab = "action" | "swap"

type ActionPageTabsValue = {
  tab: ActionPageTab
  setTab(tab: ActionPageTab): void
  actionLabel: string
  symbols: Symbols
  reportSymbols(symbols: Symbols): void
}

const ActionPageTabsContext = createContext<ActionPageTabsValue | null>(null)

/**
 * The tab row of an `/actions` card (empty-states spec, decision 9, Josue 2 Dec 2026): the action's own tab, then Swap,
 * as on the detail pages' panels. Swap is the detail pages' Swap form unchanged, prefilled with the tokens the action
 * shows (`useReportActionSwapSymbols`).
 */
export function ActionPageTabsProvider({ actionLabel, children }: { actionLabel: string; children: ReactNode }) {
  const [tab, setTab] = useState<ActionPageTab>("action")
  const [symbols, setSymbols] = useState<Symbols>([])
  const reportSymbols = useCallback((next: Symbols) => {
    setSymbols((current) =>
      current.length === next.length && current.every((symbol, i) => symbol === next[i]) ? current : next,
    )
  }, [])
  const value = useMemo(
    () => ({ tab, setTab, actionLabel, symbols, reportSymbols }),
    [tab, actionLabel, symbols, reportSymbols],
  )
  return <ActionPageTabsContext.Provider value={value}>{children}</ActionPageTabsContext.Provider>
}

export function useActionPageTabs() {
  return useContext(ActionPageTabsContext)
}

/** Reports the tokens an action shows, so the page's Swap tab opens prefilled with them. Outside `/actions`, a no-op. */
export function useReportActionSwapSymbols(symbols: Symbols) {
  const report = useContext(ActionPageTabsContext)?.reportSymbols
  const key = symbols.map((symbol) => symbol ?? "").join("|")
  useEffect(() => {
    report?.(key ? key.split("|").map((symbol) => symbol || null) : [])
  }, [report, key])
}

/** The tab row, rendered by the page shell under the title. */
export function ActionPageTabRow() {
  const tabs = useContext(ActionPageTabsContext)
  if (!tabs) return null
  return (
    <DetailActionTabs
      items={[
        { id: "action" as const, label: tabs.actionLabel },
        { id: "swap" as const, label: "Swap" },
      ]}
      value={tabs.tab}
      onChange={tabs.setTab}
      ariaLabel="Actions"
    />
  )
}
