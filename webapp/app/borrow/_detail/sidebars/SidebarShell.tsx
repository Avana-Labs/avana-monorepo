"use client"

import { ActionLoadingPoolContext, WaitingCollateralCard } from "@/app/components/action-page/action-session-loading"
import { RestingCostLine } from "@/app/components/action-page/action-cost-line"
import { getTokenIconMeta } from "@/app/lib/token-icons"
import { useCallback, useContext, useEffect, useLayoutEffect, useSyncExternalStore, type ReactNode } from "react"
import { usePathname } from "next/navigation"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import { preloadProductSessionRuntime } from "@/app/components/action-page/product-session-runtime-loader"
import { cn } from "@/lib/utils"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { ActionAmountCard } from "@/app/components/action-page/action-amount-card"
import { DetailSidebarActionCard } from "@/app/components/action-page/detail-sidebar-action-card"
import { ActionMainButton } from "@/app/components/action-page/action-main-button"
import { ActionTabPanel } from "@/app/components/action-page/action-page-tabs"
import { DetailActionTabs } from "@/app/components/detail-action-tabs"
import { ActionLeverageRuler } from "@/app/components/action-page/action-leverage-ruler"
import { AvanaIdentityContext, LoopSessionContext } from "@/app/lib/avana-session/avana-sessions-context"
import { LOOP_ACTION_MIN_LEVERAGE, LOOP_ACTION_SLIDER_STEP, LOOP_DEFAULT_LEVERAGE, loopRulerMax } from "@/app/lib/loop-system/leverage-limits"
import { transactAccessCtaLabel, useTransactAccess } from "@/app/lib/transact-access"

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

/**
 * The pool's tab row: four one-word tabs, always the same (B11, Josue 8 Dec 2026: at most four tabs, one word each; no
 * Swap tab on a pool). With nothing pledged, Remove, Increase and Collect still show their card: its button pledges.
 */
export const POOL_TAB_ITEMS = [
  { id: "pledge", label: "Pledge" },
  { id: "remove", label: "Remove" },
  { id: "increase", label: "Increase" },
  { id: "claim", label: "Collect" },
] as const

/**
 * The pool's tabs for the page's mode. Sandbox pledges have no Uniswap NFT to add to, so Sandbox has no Increase tab
 * (S13). The loading shell and the loaded sidebar both call this, so the row never jumps from four tabs to three.
 */
export function poolTabItems(sandbox: boolean) {
  return sandbox ? POOL_TAB_ITEMS.filter((item) => item.id !== "increase") : POOL_TAB_ITEMS
}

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

/** The last part of a detail page's path, decoded ("uni-v3-stable:crvusd"). */
function lastPathPart(path: string): string {
  const part = path.split("/").filter(Boolean).at(-1) ?? ""
  try {
    return decodeURIComponent(part)
  } catch {
    return part
  }
}

/** A token's display symbol ("crvusd" → "crvUSD") when the app knows the token, else undefined: never a guess. */
function knownTokenSymbol(slug: string): string | undefined {
  if (!slug) return undefined
  const meta = getTokenIconMeta(slug)
  return meta.iconUrl ? meta.symbol : undefined
}

/**
 * A Loop market's pair and debt from its address ("eth-gho--gho"), each when its tokens are known. A Sepolia market's
 * address names its debt only ("sepolia-market-3-105--usdc"): its debt pill still fills in (22 Dec QA: blank pills).
 */
function loopTokensFromPath(path: string): { pair: [string, string] | null; debt: string | undefined } {
  const slug = lastPathPart(path)
  const at = slug.lastIndexOf("--")
  if (at <= 0) return { pair: null, debt: undefined }
  const parts = slug.slice(0, at).split("-").map(knownTokenSymbol)
  const debt = knownTokenSymbol(slug.slice(at + 2))
  const [first, second] = parts
  return { pair: parts.length === 2 && first && second ? [first, second] : null, debt }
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
export function SidebarShellPanel({ children, button }: { children: ReactNode; button?: string }) {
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
          <div className="flex min-h-0 flex-1 flex-col gap-1">
            {children}
            <SidebarShellButton button={button} />
            {/* The form's fee line under its button; the gas fills in once the form has its action. */}
            <RestingCostLine />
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
  /** The token(s) the pill shows: one asset, or a pair's two tokens (the pill is then the two icons, as on the page). */
  symbols?: readonly string[]
  variant?: "raised" | "inset"
}) {
  const [first, second] = symbols
  const { exact } = useCurrency()
  return (
    <ActionAmountCard
      label={label}
      amount=""
      onAmountChange={noop}
      approxUsdLabel={exact(0)}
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
 * The main button as the panel draws it while its data loads (WaitingButton in action-session-loading.tsx, S7-103): the
 * words the form opens on ("Enter amount", or `button`) on the grey disabled button, or, for a viewer who can't transact
 * yet, the brand access button ("Enter the testnet", as ActionAccessPanel). C33 (Josue, 7 Dec 2026): the shell drew an empty brand bar that then turned grey or gained its
 * text; it is now the panel's own first frame. Nothing in the shell can be clicked (aria-disabled, no pointer events).
 */
function SidebarShellButton({ button }: { button?: string }) {
  const accessLabel = transactAccessCtaLabel(useTransactAccess())
  return (
    <div style={{ pointerEvents: "none" }} aria-disabled="true">
      <ActionMainButton 
        state={
          accessLabel
            ? { kind: "step", label: accessLabel }
            : button
              ? { kind: "blocked", reason: button }
              : { kind: "input" }
        }
      />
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
        ariaLabel="Earn actions"
        className={LEND_RAIL_TOP}
      >
        <SidebarShellPanel>
          <SidebarShellAmountCard label="Deposit" symbols={symbol ? [symbol] : []} />
        </SidebarShellPanel>
      </DetailRailFrame>
    </div>
  )
}

/**
 * What a Loop sidebar drew before any input, per detail page, for this tab: its card's label and, for an open loop, its
 * leverage ruler. The page's shell draws the same rows on the next visit, so the form does not grow under it.
 */
export type LoopShellShape = {
  adding: boolean
  ruler: { min: number; max: number; step: number } | null
}

const LOOP_SHAPES_KEY = "avana.loop.sidebar-shape.v1"
let loopShapes: Record<string, LoopShellShape> | null = null

function readLoopShapes(): Record<string, LoopShellShape> {
  if (loopShapes) return loopShapes
  try {
    loopShapes = JSON.parse(window.sessionStorage.getItem(LOOP_SHAPES_KEY) ?? "{}") as Record<string, LoopShellShape>
  } catch {
    loopShapes = {}
  }
  return loopShapes
}

/** Kept by the Loop sidebar (loop-action-page-client) under its detail page's path. */
export function rememberLoopShellShape(path: string, shape: LoopShellShape) {
  if (typeof window === "undefined" || !path) return
  const shapes = readLoopShapes()
  if (JSON.stringify(shapes[path]) === JSON.stringify(shape)) return
  loopShapes = { ...shapes, [path]: shape }
  try {
    window.sessionStorage.setItem(LOOP_SHAPES_KEY, JSON.stringify(loopShapes))
  } catch {
    // Storage full or blocked: the shape lives in memory for this page's life.
  }
}

const noSubscribe = () => () => {}

/**
 * The pool a Borrow asset sidebar's form opened on for a wallet (the pool it has pledged), per detail page, in this tab:
 * its name and two tokens. Until the wallet is read on the next visit, the waiting card names that pool instead of
 * "Select Pool", and the form only fills in its figure (Josue, 22 Dec: no pool step, no pool jumping).
 */
export type AssetShellPool = { wallet: string; name: string; symbols: readonly [string, string] }

const ASSET_POOLS_KEY = "avana.borrow.sidebar-pool.v1"
let assetPools: Record<string, AssetShellPool> | null = null

function readAssetPools(): Record<string, AssetShellPool> {
  if (assetPools) return assetPools
  try {
    assetPools = JSON.parse(window.sessionStorage.getItem(ASSET_POOLS_KEY) ?? "{}") as Record<string, AssetShellPool>
  } catch {
    assetPools = {}
  }
  return assetPools
}

/** Kept by the sidebar's Borrow form (borrow-action-page-client) once the wallet is read: the pool it opened on, or null. */
export function rememberAssetShellPool(path: string, pool: AssetShellPool | null) {
  if (typeof window === "undefined" || !path) return
  const pools = readAssetPools()
  if (JSON.stringify(pools[path] ?? null) === JSON.stringify(pool)) return
  const next = { ...pools }
  if (pool) next[path] = pool
  else delete next[path]
  assetPools = next
  try {
    window.sessionStorage.setItem(ASSET_POOLS_KEY, JSON.stringify(next))
  } catch {
    // Storage full or blocked: the pool lives in memory for this page's life.
  }
}

/** The pool this page's sidebar opened on last in this tab; null for another wallet (when `wallet` is known). */
export function useAssetShellPool(path: string, wallet?: string): AssetShellPool | null {
  const remembered = useSyncExternalStore(
    noSubscribe,
    () => readAssetPools()[path] ?? null,
    () => null,
  )
  return remembered && (!wallet || remembered.wallet.toLowerCase() === wallet.toLowerCase()) ? remembered : null
}

/**
 * The shape the Loop sidebar will draw: from the wallet's loops when the session has read them (a loop in this pool
 * shows the ruler, as the sidebar does), else what this page's sidebar drew last in this tab.
 */
function useLoopShellShape(path: string): LoopShellShape | null {
  const remembered = useSyncExternalStore(
    noSubscribe,
    () => readLoopShapes()[path] ?? null,
    () => null,
  )
  const loop = useContext(LoopSessionContext)
  const sandbox = useIsSandbox()
  const slug = decodeURIComponent(path.split("/").filter(Boolean).at(-1) ?? "")
  const market = loop?.markets.find((entry) => entry.id === slug)
  if (!loop?.positionsLoaded || !market) return remembered
  const held = loop.positions.some((entry) => entry.marketSlug === market.poolSlug)
  return {
    adding: held && sandbox,
    ruler: held ? { min: LOOP_ACTION_MIN_LEVERAGE, max: loopRulerMax(market), step: LOOP_ACTION_SLIDER_STEP } : null,
  }
}

/**
 * The Loop sidebar in the loading shell: Loop selected, its two cards (the pledged pair and its debt) and the leverage
 * ruler, which the form always shows (S7-103): at this page's own range when it is known, else at rest without figures,
 * as the waiting form draws it (LoopLoadingPanel). A Sandbox loop opens on a typed amount, a real one on its leverage.
 * `pair` and `debt` are the market's tokens, when known.
 */
export function LoopSidebarShell({ pair: givenPair = [], debt: givenDebt }: { pair?: readonly string[]; debt?: string }) {
  const path = usePathname() ?? ""
  const shape = useLoopShellShape(path)
  const sandbox = useIsSandbox()
  // A reload has no row that named the tokens: the page's address does ("eth-gho--gho" is ETH / GHO, borrowing GHO).
  const fromPath = loopTokensFromPath(path)
  const pair = givenPair.length > 0 ? givenPair : (fromPath.pair ?? [])
  const debt = givenDebt ?? fromPath.debt
  return (
    <div className={SIDEBAR_CLASS}>
      <DetailRailFrame
        items={LOOP_TAB_ITEMS}
        tab="loop"
        onTabChange={noop}
        ariaLabel="Loop actions"
        className={RAIL_TOP}
      >
        <SidebarShellPanel button={sandbox ? undefined : "Adjust leverage"}>
          <SidebarShellAmountCard label={shape?.adding ? "Add collateral" : "Collateral"} symbols={pair} />
          <div>
            <SidebarShellAmountCard label="Debt" symbols={debt ? [debt] : []} variant="inset" />
          </div>
          <div>
            {shape?.ruler ? (
              <ActionLeverageRuler
                value={String(shape.ruler.min)}
                onChange={noop}
                min={shape.ruler.min}
                max={shape.ruler.max}
                step={shape.ruler.step}
                label="Your leverage"
              />
            ) : (
              <ActionLeverageRuler
                pending
                value={sandbox ? String(LOOP_DEFAULT_LEVERAGE) : "1"}
                onChange={noop}
                max={2.2}
                label="Your leverage"
              />
            )}
          </div>
        </SidebarShellPanel>
      </DetailRailFrame>
    </div>
  )
}

/** The Borrow pool sidebar in the loading shell: Pledge selected, its card with bars. `pair` is the pool's tokens. */
export function PoolSidebarShell({ pair = [] }: { pair?: readonly string[] }) {
  const sandbox = useIsSandbox()
  return (
    <div className={SIDEBAR_CLASS}>
      <DetailRailFrame
        items={poolTabItems(sandbox)}
        tab="pledge"
        onTabChange={noop}
        ariaLabel="Pool actions"
        className={RAIL_TOP}
      >
        <SidebarShellPanel>
          <SidebarShellAmountCard label="Pledge" symbols={pair} />
        </SidebarShellPanel>
      </DetailRailFrame>
    </div>
  )
}

/** The Borrow asset sidebar in the loading shell: Borrow selected, its card with bars. `symbol` is the asset. */
export function AssetSidebarShell({ symbol: givenSymbol }: { symbol?: string }) {
  const path = usePathname() ?? ""
  // A reload has no row that named the asset: the page's address does ("uni-v3-stable:crvusd" is crvUSD).
  const symbol = givenSymbol ?? knownTokenSymbol(lastPathPart(path).split(":").at(-1) ?? "")
  // The pool the wallet's form opened on last in this tab; a guest has none.
  const guest = useTransactAccess() === "guest"
  const remembered = useAssetShellPool(path, useContext(AvanaIdentityContext)?.walletId || undefined)
  const pool = guest ? null : remembered
  return (
    <ActionLoadingPoolContext.Provider value={pool}>
    <div className={SIDEBAR_CLASS}>
      <DetailRailFrame
        items={ASSET_TAB_ITEMS}
        tab="borrow"
        onTabChange={noop}
        ariaLabel="Asset actions"
        className={RAIL_TOP}
      >
        <SidebarShellPanel>
          {/* The Borrow form's two boxes, collateral then amount, so the loaded form only fills them in (no flicker). */}
          <WaitingCollateralCard />
          <SidebarShellAmountCard label="Borrow" symbols={symbol ? [symbol] : []} variant="inset" />
        </SidebarShellPanel>
      </DetailRailFrame>
    </div>
    </ActionLoadingPoolContext.Provider>
  )
}
