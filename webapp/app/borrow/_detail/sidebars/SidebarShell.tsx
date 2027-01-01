"use client"

import { replaceAddress } from "@/app/lib/navigation/replace-address"
import { ActionLoadingPoolContext, WaitingCollateralCard } from "@/app/components/action-page/action-session-loading"
import { RestingCostLine } from "@/app/components/action-page/action-cost-line"
import { knownTokenSymbol, loopTokensOfId } from "@/app/components/action-page/link-tokens"
import { useCallback, useContext, useEffect, useSyncExternalStore, type ReactNode } from "react"
import { usePathname, useSearchParams } from "next/navigation"
import { marketIdAt } from "@/app/lib/market-address/book"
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

export function noop() {}

export const SIDEBAR_CLASS = "flex w-full flex-col gap-12"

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
  { id: "loop", label: "Leverage" },
  { id: "deleverage", label: "Deleverage" },
  { id: "close", label: "Close" },
  { id: "swap", label: "Swap" },
] as const

export const ASSET_TAB_ITEMS = [
  { id: "borrow", label: "Borrow" },
  { id: "repay", label: "Repay" },
  { id: "swap", label: "Swap" },
] as const

export const POOL_TAB_ITEMS = [
  { id: "pledge", label: "Pledge" },
  { id: "remove", label: "Remove" },
  { id: "increase", label: "Increase" },
  { id: "claim", label: "Collect" },
] as const

/** The pool's tabs for the page's mode. The loading shell and the loaded sidebar both call this, so the row never jumps from four tabs to three. */
export function poolTabItems(sandbox: boolean) {
  return sandbox ? POOL_TAB_ITEMS.filter((item) => item.id !== "increase") : POOL_TAB_ITEMS
}

/** The last tab picked, until the router's query names it: the router draws a new address a moment after the click. */
let railPick: { path: string; tab: string; word: string | null } | null = null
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

/** A tab's word in the address (?tab=<word>): its action's word, so the Collect tab is ?tab=collect. */
const TAB_WORDS: Readonly<Record<string, string>> = { claim: "collect" }
export const detailTabWord = (tab: string) => TAB_WORDS[tab] ?? tab

/** The page's tab: the address's ?tab= when it names one of the page's tabs, else the first. A pick shows at once and writes ?tab= in place (no new history entry); the first tab leaves the address plain. */
export function useDetailRailTab<T extends string>(defaultTab: T, ids: readonly T[]): [T, (tab: T) => void] {
  const path = usePathname() ?? ""
  const word = useSearchParams()?.get("tab") ?? null
  useSyncExternalStore(subscribeRailTabs, railTabsVersion, railTabsVersion)
  const pick = railPick?.path === path && new URLSearchParams(window.location.search).get("tab") === railPick.word ? railPick : null
  useEffect(() => {
    if (railPick?.path === path && railPick.word === word) railPick = null
  })
  const tab = ids.find((id) => id === pick?.tab) ?? ids.find((id) => word !== null && detailTabWord(id) === word) ?? defaultTab
  const setTab = useCallback(
    (next: T) => {
      const url = new URL(window.location.href)
      if (next === defaultTab) url.searchParams.delete("tab")
      else url.searchParams.set("tab", detailTabWord(next))
      if (url.href === window.location.href) return
      railPick = { path, tab: next, word: url.searchParams.get("tab") }
      replaceAddress(url)
      notifyRailTabs()
    },
    [path, defaultTab],
  )
  return [tab, setTab]
}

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

function lastPathPart(path: string): string {
  const part = path.split("/").filter(Boolean).at(-1) ?? ""
  try {
    return decodeURIComponent(part)
  } catch {
    return part
  }
}

const EMPTY_PILL = " "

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
            {/* The room for the form's fee line under its button, which shows once there is an amount. */}
            <RestingCostLine />
          </div>
        </div>
      </div>
    </DetailSidebarActionCard>
  )
}

export function SidebarShellAmountCard({
  label,
  symbols = [],
  variant = "raised",
}: {
  label: string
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

export type LoopShellShape = {
  adding: boolean
  ruler: { min: number; max: number; step: number } | null
}

const LOOP_SHAPES_KEY = "avana.loop.sidebar-shape.v2"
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

export function rememberLoopShellShape(marketId: string, shape: LoopShellShape) {
  if (typeof window === "undefined" || !marketId) return
  const shapes = readLoopShapes()
  if (JSON.stringify(shapes[marketId]) === JSON.stringify(shape)) return
  loopShapes = { ...shapes, [marketId]: shape }
  try {
    window.sessionStorage.setItem(LOOP_SHAPES_KEY, JSON.stringify(loopShapes))
  } catch {
    // Storage full or blocked: the shape lives in memory for this page's life.
  }
}

const noSubscribe = () => () => {}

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

export function useAssetShellPool(path: string, wallet?: string): AssetShellPool | null {
  const remembered = useSyncExternalStore(
    noSubscribe,
    () => readAssetPools()[path] ?? null,
    () => null,
  )
  return remembered && (!wallet || remembered.wallet.toLowerCase() === wallet.toLowerCase()) ? remembered : null
}

/** The Loop market the address names (`<pair>?borrow=<debt>`): its id, and its tokens as the address spells them. */
function useLoopOfAddress() {
  const path = usePathname() ?? ""
  const debt = useSearchParams()?.get("borrow") ?? ""
  // A pair whose pools share an address ends with its fee tier ("gho-usdc-0.05").
  const pair = lastPathPart(path).replace(/-(?:\d[\d.]*|dynamic)$/, "")
  return { id: marketIdAt("loop", `${path}?borrow=${debt}`), ...loopTokensOfId(`${pair}--${debt}`) }
}

function useLoopShellShape(marketId: string | null): LoopShellShape | null {
  const remembered = useSyncExternalStore(
    noSubscribe,
    () => (marketId ? readLoopShapes()[marketId] : null) ?? null,
    () => null,
  )
  const loop = useContext(LoopSessionContext)
  const sandbox = useIsSandbox()
  const market = loop?.markets.find((entry) => entry.id === marketId)
  if (!loop?.positionsLoaded || !market) return remembered
  const held = loop.positions.some((entry) => entry.marketSlug === market.poolSlug)
  return {
    adding: held && sandbox,
    ruler: held ? { min: LOOP_ACTION_MIN_LEVERAGE, max: loopRulerMax(market), step: LOOP_ACTION_SLIDER_STEP } : null,
  }
}

export function LoopSidebarShell({ pair: givenPair = [] }: { pair?: readonly string[] }) {
  const { id, pair: addressPair, debt } = useLoopOfAddress()
  const shape = useLoopShellShape(id)
  const sandbox = useIsSandbox()
  const pair = givenPair.length > 0 ? givenPair : (addressPair ?? [])
  return (
    <div className={SIDEBAR_CLASS}>
      <DetailRailFrame
        items={LOOP_TAB_ITEMS}
        tab="loop"
        onTabChange={noop}
        ariaLabel="Leverage actions"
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

export function AssetSidebarShell({ symbol: givenSymbol }: { symbol?: string }) {
  const path = usePathname() ?? ""
  const symbol = givenSymbol ?? knownTokenSymbol(lastPathPart(path).split(":").at(-1) ?? "")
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
