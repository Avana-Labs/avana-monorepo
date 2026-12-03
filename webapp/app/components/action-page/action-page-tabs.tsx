"use client"

import { createContext, useCallback, useContext, useMemo, type ReactNode } from "react"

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
