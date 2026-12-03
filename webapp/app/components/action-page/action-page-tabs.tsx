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

/** A tabbed panel's tabs, as the action in it sees them. */
export type ActionTabSwitch = { has(tab: string): boolean; open(tab: string): void }

const ActionTabSwitchContext = createContext<ActionTabSwitch | null>(null)

/**
 * Lets the action in a tabbed panel switch tabs: its next step ("Swap for USDC", "Deposit USDC") opens the tab that
 * gets or creates what is missing, instead of a link under the card (empty-states spec, decisions 2 and 3).
 */
export function ActionTabSwitchProvider({
  tabs,
  onSwitch,
  children,
}: {
  tabs: readonly string[]
  onSwitch: (tab: string) => void
  children: ReactNode
}) {
  const key = tabs.join("|")
  const value = useMemo<ActionTabSwitch>(() => {
    const ids = key.split("|")
    return {
      has: (tab) => ids.includes(tab),
      open: (tab) => {
        if (ids.includes(tab)) onSwitch(tab)
      },
    }
  }, [key, onSwitch])
  return <ActionTabSwitchContext.Provider value={value}>{children}</ActionTabSwitchContext.Provider>
}

/** The body of a detail panel under its tab row: the action in it can open the panel's other tabs. */
export function ActionTabPanel<T extends string>({
  items,
  onSwitch,
  children,
}: {
  items: readonly { id: T }[]
  onSwitch: (tab: T) => void
  children: ReactNode
}) {
  return (
    <ActionTabSwitchProvider tabs={items.map((item) => item.id)} onSwitch={onSwitch as (tab: string) => void}>
      <div className="mt-3">{children}</div>
    </ActionTabSwitchProvider>
  )
}

/**
 * A next step that opens one of the panel's tabs when it has it ("Swap for USDC" on the Swap tab), and follows `href`
 * otherwise (a card without that tab, such as the home card).
 */
export function useActionStep() {
  const tabs = useContext(ActionTabSwitchContext)
  return useCallback(
    (tab: string, href: string): { onSelect?: () => void; href?: string } =>
      tabs?.has(tab) ? { onSelect: () => tabs.open(tab) } : { href },
    [tabs],
  )
}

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
  const switchTab = useCallback((tab: string) => setTab(tab === "swap" ? "swap" : "action"), [])
  return (
    <ActionPageTabsContext.Provider value={value}>
      <ActionTabSwitchProvider tabs={["swap"]} onSwitch={switchTab}>
        {children}
      </ActionTabSwitchProvider>
    </ActionPageTabsContext.Provider>
  )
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
