"use client"

import { useCallback, useEffect, useLayoutEffect, useSyncExternalStore, type ReactNode } from "react"
import { usePathname } from "next/navigation"
import { Skeleton } from "@/components/ui/skeleton"
import { preloadProductSessionRuntime } from "@/app/components/action-page/product-session-runtime-loader"
import { cn } from "@/lib/utils"
import { ActionAmountCard } from "@/app/components/action-page/action-amount-card"
import { DetailSidebarActionCard } from "@/app/components/action-page/detail-sidebar-action-card"
import { primaryCtaClass } from "@/app/components/action-page/action-cta"
import { ACTION_INSET_CLASS } from "@/app/components/action-page/action-surface-tokens"
import { ActionTabPanel } from "@/app/components/action-page/action-page-tabs"
import { DetailActionTabs } from "@/app/components/detail-action-tabs"
import { useTranslation } from "@/app/lib/i18n/use-translation"

/**
 * The detail sidebars' frame (their tab rows and the panel under them) and the loading shell's copy of each sidebar.
 * The sidebars (Lend, Loop, Borrow pool, Borrow asset) and the pages' loading shell (app/components/loading-states.tsx)
 * draw the same frame and tabs, so the shell's tabs and panel sit where the page's do. Kept apart from the sidebars'
 * own modules, which bring the actions in, so the loading shell stays small.
 */

export function noop() {}

/** The sidebar column's stack. */
export const SIDEBAR_CLASS = "flex w-full flex-col gap-12"

/**
 * Where the tab row starts: on the title's divider line, every detail page alike (UX18, Josue 5 Dec: the sidebar card
 * starts where the identity row's line is, as tokens.xyz's). Lend keeps its own name for the same top.
 */
export const LEND_RAIL_TOP = "mt-0"
export const RAIL_TOP = "mt-0"

// The action stays alone in its panel: getting the asset is the Swap tab, never a link under the card.
export const LEND_TAB_ITEMS = [
  { id: "deposit", label: "Deposit" },
  { id: "withdraw", label: "Withdraw" },
  { id: "swap", label: "Swap" },
] as const

// The action stays alone in its panel: getting the pair's tokens is the Swap tab, never a link under the card.
export const LOOP_TAB_ITEMS = [
  { id: "loop", label: "Loop" },
  { id: "deleverage", label: "Deleverage" },
  { id: "close", label: "Close" },
  { id: "swap", label: "Swap" },
] as const

// Every action panel has a Swap tab (empty-states spec, decision 9): the detail pages' Swap form, buying this asset.
export const ASSET_TAB_ITEMS = [
  { id: "borrow", label: "Borrow" },
  { id: "repay", label: "Repay" },
  { id: "swap", label: "Swap" },
] as const

export const POOL_TAB_ITEMS = [
  { id: "pledge", label: "Pledge" },
  { id: "remove", label: "Remove" },
  { id: "claim", label: "Collect fees" },
] as const

/** Swap ends the pool's tab row: the action stays alone in its panel, and the pool's tokens come from this tab. */
export const POOL_SWAP_TAB = { id: "swap", label: "Swap" } as const

/** The pool's tab row for a wallet with nothing pledged there (Increase joins it once there is a pledged position). */
export const POOL_START_TAB_ITEMS = [...POOL_TAB_ITEMS, POOL_SWAP_TAB] as const

/**
 * The detail page's selected sidebar tab, shared by every copy of its sidebar (A13): a guest's sidebar draws a copy
 * without a session first and the session's copy then takes its place (DetailSidebarSession), so a tab picked before
 * the swap stays picked. Kept per page while a sidebar shows it; a new visit opens on the default tab.
 */
const railTabs = new Map<string, { tab: string | null; users: number }>()
const railListeners = new Set<() => void>()
let railVersion = 0

function subscribeRailTabs(listener: () => void) {
  railListeners.add(listener)
  return () => {
    railListeners.delete(listener)
  }
}

function railTabsVersion() {
  return railVersion
}

function notifyRailTabs() {
  railVersion += 1
  for (const listener of railListeners) listener()
}

export function useDetailRailTab<T extends string>(defaultTab: T, ids: readonly T[]): [T, (tab: T) => void] {
  const key = usePathname() ?? ""
  useSyncExternalStore(subscribeRailTabs, railTabsVersion, railTabsVersion)
  useLayoutEffect(() => {
    const entry = railTabs.get(key)
    if (entry) entry.users += 1
    else railTabs.set(key, { tab: null, users: 1 })
    return () => {
      const current = railTabs.get(key)
      if (!current) return
      current.users -= 1
      if (current.users <= 0) railTabs.delete(key)
    }
  }, [key])
  const stored = railTabs.get(key)?.tab
  const tab = ids.find((id) => id === stored) ?? defaultTab
  const setTab = useCallback(
    (next: T) => {
      const entry = railTabs.get(key)
      if (entry) entry.tab = next
      else railTabs.set(key, { tab: next, users: 0 })
      notifyRailTabs()
    },
    [key],
  )
  return [tab, setTab]
}

/** A sidebar's tab row and the panel under it. */
export function DetailRailFrame<T extends string>({
  items,
  tab,
  onTabChange,
  ariaLabel,
  className,
  children,
}: {
  items: readonly { id: T; label: string }[]
  tab: T
  onTabChange: (tab: T) => void
  ariaLabel: string
  className?: string
  children: ReactNode
}) {
  return (
    <div className={cn("flex w-full flex-col", className)} data-frame="rail">
      <DetailActionTabs items={items} value={tab} onChange={onTabChange} ariaLabel={ariaLabel} />
      <ActionTabPanel items={items} onSwitch={onTabChange}>
        {children}
      </ActionTabPanel>
    </div>
  )
}

/** A pill with no token in it, the height of the loaded pill, for a shell that does not know the token yet. */
const EMPTY_PILL = " "

/**
 * The action panel before any input, as the sidebar shows it: the sidebar card, the embedded action shell's two
 * wrappers at the sidebar's density (ActionPageShell: mode "embedded", density "sidebar", no title or close), then
 * the cards and the main button. The wrappers are copied rather than rendered, to keep the action shell's flow header
 * out of the loading shell; the parity test compares them with ActionPageShell.
 *
 * While the shell shows, the code of a guest's sidebar session starts loading (DetailSidebarSession), so the page that
 * replaces the shell finds it there (T3).
 */
export function SidebarShellPanel({ children, actionLabel }: { children: ReactNode; actionLabel: string }) {
  useEffect(() => {
    preloadProductSessionRuntime()
  }, [])
  return (
    <DetailSidebarActionCard>
      <div
        className="group/action flex min-h-0 w-full flex-col text-foreground rounded-none border-0 bg-transparent shadow-none"
        data-density="sidebar"
      >
        <div className="mx-auto flex w-full flex-1 flex-col max-w-none gap-4 px-0 pb-0">
          <div className="flex min-h-0 flex-1 flex-col gap-2">
            {children}
            <SidebarShellButton label={actionLabel} />
          </div>
        </div>
      </div>
    </DetailSidebarActionCard>
  )
}

/**
 * One amount card of the panel as the form draws it before its data (A13): its label, the amount at "0", "$0.00" and
 * the token pill. No bars.
 */
export function SidebarShellAmountCard({
  label,
  symbols = [],
  variant = "raised",
}: {
  label: string
  /** The token(s) the pill shows: one asset, or a pair's two tokens (the pill then reads "LP", as on the page). */
  symbols?: readonly string[]
  variant?: "raised" | "inset"
}) {
  const [first, second] = symbols
  return (
    <ActionAmountCard
      label={label}
      amount=""
      onAmountChange={noop}
      approxUsdLabel="$0.00"
      assetLabel={first && second ? `${first} / ${second}` : (first ?? "Asset")}
      assetSymbol={first}
      borrowSymbol={second}
      unitLabel={first ? undefined : EMPTY_PILL}
      variant={variant}
      readOnly
    />
  )
}

/**
 * The main button as the page draws it when its action can go ahead: the brand fill with white text (T4), its label
 * laid out but not shown, since the page's label depends on the wallet ("Deposit", "Swap for EURC") and the shell
 * cannot know it. The label appears in place when the page arrives, with no colour change; it does change when the
 * page's button turns out disabled. Nothing in the shell can be clicked (aria-disabled, no pointer events).
 */
function SidebarShellButton({ label }: { label: string }) {
  const { t } = useTranslation()
  return (
    <div
      className={primaryCtaClass({ className: "mt-1" })}
      style={{ pointerEvents: "none" }}
      aria-disabled="true"
      aria-label={t(label)}
      data-testid="action-footer-primary"
    >
      <span aria-hidden className="invisible">
        {t(label)}
      </span>
    </div>
  )
}

/** A grey bar inside a line of text, centred on it so the line keeps its height. */
function LineBar({ className }: { className?: string }) {
  return <Skeleton className={cn("inline-block rounded-xs align-middle", className)} />
}

/** How many labels the leverage ruler puts under its track (SCALE_TICK_COUNT in action-leverage-ruler.tsx). */
const RULER_TICKS = 5

/**
 * The Loop panel's leverage ruler (ActionLeverageRuler, embedded, in the configure stage's wrapper), with bars for its
 * scale: its label (no value pill since L9), the track, and the tick labels under it, on the ruler's card inset.
 */
export function SidebarShellLeverage({ label }: { label: string }) {
  const { t } = useTranslation()
  return (
    <div>
      <div className={ACTION_INSET_CLASS}>
        <div className="text-[15px] font-semibold tracking-[-0.02em] text-foreground">{t(label)}</div>
        <div className="relative px-2 mt-6">
          <div className="pointer-events-none absolute inset-x-2 top-1/2 z-0 h-1.5 -translate-y-1/2 rounded-full bg-border/70" />
          <div className="relative z-20 h-7 w-full" />
        </div>
        <div
          className="mt-3 grid px-1 font-data text-[12px] font-medium text-muted-foreground"
          style={{ gridTemplateColumns: `repeat(${RULER_TICKS}, minmax(0, 1fr))` }}
        >
          {Array.from({ length: RULER_TICKS }, (_, index) => (
            <span
              key={index}
              className={cn(
                "tabular-nums",
                index === 0 ? "text-left" : index === RULER_TICKS - 1 ? "text-right" : "text-center",
              )}
            >
              <LineBar className="h-3 w-7" />
            </span>
          ))}
        </div>
      </div>
    </div>
  )
}

/** The Lend sidebar in the loading shell: Deposit selected, its card with bars. `symbol` is the asset, when known. */
export function LendSidebarShell({ symbol }: { symbol?: string }) {
  return (
    <div className={SIDEBAR_CLASS}>
      <DetailRailFrame
        items={LEND_TAB_ITEMS}
        tab="deposit"
        onTabChange={noop}
        ariaLabel="Lend actions"
        className={LEND_RAIL_TOP}
      >
        <SidebarShellPanel actionLabel="Deposit">
          <SidebarShellAmountCard label="Deposit" symbols={symbol ? [symbol] : []} />
        </SidebarShellPanel>
      </DetailRailFrame>
    </div>
  )
}

/**
 * The Loop sidebar in the loading shell: Loop selected, its two cards (the pledged pair and its debt) and the leverage
 * ruler, with bars. `pair` and `debt` are the market's tokens, when known.
 */
export function LoopSidebarShell({ pair = [], debt }: { pair?: readonly string[]; debt?: string }) {
  return (
    <div className={SIDEBAR_CLASS}>
      <DetailRailFrame
        items={LOOP_TAB_ITEMS}
        tab="loop"
        onTabChange={noop}
        ariaLabel="Loop actions"
        className={RAIL_TOP}
      >
        <SidebarShellPanel actionLabel="Loop">
          <SidebarShellAmountCard label="Collateral" symbols={pair} />
          <div>
            <SidebarShellAmountCard label="Debt" symbols={debt ? [debt] : []} variant="inset" />
          </div>
          <SidebarShellLeverage label="Leverage" />
        </SidebarShellPanel>
      </DetailRailFrame>
    </div>
  )
}

/** The Borrow pool sidebar in the loading shell: Pledge selected, its card with bars. `pair` is the pool's tokens. */
export function PoolSidebarShell({ pair = [] }: { pair?: readonly string[] }) {
  return (
    <div className={SIDEBAR_CLASS}>
      <DetailRailFrame
        items={POOL_START_TAB_ITEMS}
        tab="pledge"
        onTabChange={noop}
        ariaLabel="Pool actions"
        className={RAIL_TOP}
      >
        <SidebarShellPanel actionLabel="Pledge">
          <SidebarShellAmountCard label="Pledge" symbols={pair} />
        </SidebarShellPanel>
      </DetailRailFrame>
    </div>
  )
}

/** The Borrow asset sidebar in the loading shell: Borrow selected, its card with bars. `symbol` is the asset. */
export function AssetSidebarShell({ symbol }: { symbol?: string }) {
  return (
    <div className={SIDEBAR_CLASS}>
      <DetailRailFrame
        items={ASSET_TAB_ITEMS}
        tab="borrow"
        onTabChange={noop}
        ariaLabel="Asset actions"
        className={RAIL_TOP}
      >
        <SidebarShellPanel actionLabel="Borrow">
          <SidebarShellAmountCard label="Borrow" symbols={symbol ? [symbol] : []} />
        </SidebarShellPanel>
      </DetailRailFrame>
    </div>
  )
}
