/**
 * The sandbox backend for this browser tab.
 *
 * Boots the in-process engine once, at the browser's first idle moment (restoring the visitor's
 * session from sessionStorage when present, otherwise seeding a fresh $1M starter wallet), routes
 * market reads to the static snapshot, refreshes token prices from the live API, and saves session
 * state once changes settle (at once when the tab is hidden). Closing the tab ends the session; the
 * next visit starts over.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  getFunctionName,
  type FunctionArgs,
  type FunctionReference,
  type FunctionReturnType,
} from "@sandbox/app/lib/sandbox-engine/_generated/api"
import type { SandboxEngine } from "@sandbox/app/lib/sandbox-engine/runtime/engine"
import type { EngineSeed, PersistedState } from "@sandbox/app/lib/sandbox-engine/runtime/boot"
import { isSnapshotPath, resolveSnapshotQuery } from "@sandbox/app/lib/sandbox-data/snapshot-resolver"
import { purgeLegacyLocalSessionCaches } from "@sandbox/app/lib/safe-local-storage"
import { registryStockPriceIds } from "@sandbox/app/lib/tokens/registry"
import { createIdleSaver, whenIdle } from "./idle"

export const SANDBOX_WALLET = "0x0000000000000000000000000000000000000a11"

const STORAGE_KEY = "avana.sandbox.session.v1"
const PRICE_REFRESH_MS = 10 * 60 * 1000

let enginePromise: Promise<SandboxEngine> | null = null

/** Upper bound on waiting for live prices before a new wallet is funded. */
const BOOT_PRICE_WAIT_MS = 2_500

/**
 * A first visit paints and hydrates before the engine boots, at the browser's first idle moment (at most this long);
 * the screens' first interaction waits for it.
 */
const BOOT_IDLE_TIMEOUT_MS = 3_000
/** Saving the session copies every table: it waits for changes to settle, then for an idle moment. */
const PERSIST_DEBOUNCE_MS = 2_000
const PERSIST_IDLE_TIMEOUT_MS = 2_000
/** The first live-price refresh after boot reprices every pool: it waits for an idle moment too. */
const FIRST_REFRESH_IDLE_TIMEOUT_MS = 5_000

/**
 * Live stock quotes as engine price rows (one per registry symbol, e.g. AAPL and AAPLc), so
 * stock LP pools are valued by the engine exactly as the screens value them.
 */
async function stockPriceRows(now: number) {
  const res = await fetch("/api/stock-prices")
  if (!res.ok) return []
  const body = (await res.json()) as { prices?: Record<string, number> }
  const tickers = body.prices ?? {}
  const rows = []
  for (const [symbol, ticker] of Object.entries(registryStockPriceIds())) {
    const priceUsd = tickers[ticker.toUpperCase()]
    if (typeof priceUsd !== "number" || !Number.isFinite(priceUsd) || priceUsd <= 0) continue
    rows.push({
      symbol: symbol.toLowerCase(),
      llamaId: `stock:${ticker.toUpperCase()}`,
      priceUsd,
      confidence: 1,
      source: "stock-prices",
      sourceUpdatedAt: now,
      fetchedAt: now,
      snapshotAt: now,
      status: "fresh" as const,
      updatedAt: now,
    })
  }
  return rows
}

/** Refresh crypto + stock quotes, then reprice every LP pool from its constituents. */
async function refreshLivePrices(engine: SandboxEngine) {
  await Promise.allSettled([
    engine.runAction("prices:refreshPrices"),
    stockPriceRows(Date.now()).then((rows) =>
      rows.length ? engine.runMutation("prices:upsertPrices", { rows }) : undefined,
    ),
  ])
  await engine.runMutation("prices:refreshPoolLpPrices", {}).catch(() => undefined)
}

const withTimeout = (promise: Promise<unknown>, ms: number) =>
  Promise.race([promise, new Promise((resolve) => setTimeout(resolve, ms))])

function readPersisted(): PersistedState | null {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY)
    return raw ? (JSON.parse(raw) as PersistedState) : null
  } catch {
    return null
  }
}

function persist(engine: SandboxEngine, version: number) {
  try {
    const dump = engine.db.dumpTables(engine.db.tableNames())
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ ...dump, version }))
  } catch {
    // Storage full or blocked (private mode): the session simply won't survive a reload.
  }
}

/** Clears the visitor's sandbox session and reloads into a fresh starter wallet. */
export function resetSandboxSession() {
  try {
    window.sessionStorage.removeItem(STORAGE_KEY)
    // Portfolio 2's seeded history ends on the old wallet's figures (`use-portfolio-history.ts`, SANDBOX_ANCHOR_KEY).
    window.sessionStorage.removeItem("avana.sandbox.portfolio-anchor.v1")
  } catch {
    // Storage blocked: the reload below still starts a fresh in-memory session.
  }
  window.location.reload()
}

export function getSandboxEngine(): Promise<SandboxEngine> {
  if (typeof window === "undefined") return Promise.reject(new Error("The sandbox engine runs in the browser"))
  if (enginePromise) return enginePromise
  const booting = (async () => {
    await whenIdle(BOOT_IDLE_TIMEOUT_MS)
    purgeLegacyLocalSessionCaches()
    const stored = readPersisted()
    const loadSeed = () =>
      import("@sandbox/app/lib/sandbox-data/engine-seed.json").then((m: any) => (m.default ?? m) as EngineSeed)
    // A returning tab restores its saved tables; only a new (or outdated) session needs the seed.
    const seedEarly = stored ? null : loadSeed()
    const { bootEngine, PERSIST_VERSION } = await import("@sandbox/app/lib/sandbox-engine/runtime/boot")
    const persisted = stored?.version === PERSIST_VERSION ? stored : null
    const seed = persisted ? (null as unknown as EngineSeed) : await (seedEarly ?? loadSeed())
    const engine = await bootEngine({
      seed,
      wallet: SANDBOX_WALLET,
      persisted,
      external: (path, args) => (isSnapshotPath(path) ? resolveSnapshotQuery(path, args) : undefined),
      beforeClaim: (fresh) => withTimeout(refreshLivePrices(fresh), BOOT_PRICE_WAIT_MS).then(() => undefined),
    })

    const saver = createIdleSaver(() => persist(engine, PERSIST_VERSION), PERSIST_DEBOUNCE_MS, PERSIST_IDLE_TIMEOUT_MS)
    engine.subscribe(() => saver.schedule())
    saver.schedule()
    // Hiding or leaving the tab saves at once, so a reload right after an action keeps it.
    window.addEventListener("pagehide", () => saver.flush())
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") saver.flush()
    })

    // Offline or upstream down: the seeded / last-known quotes stay in place.
    const refreshPrices = () => refreshLivePrices(engine).catch(() => undefined)
    void whenIdle(FIRST_REFRESH_IDLE_TIMEOUT_MS).then(refreshPrices)
    // A hidden tab skips the refresh (no price or stock request while nobody looks); the next visible tick catches up.
    window.setInterval(() => {
      if (document.visibilityState !== "hidden") void refreshPrices()
    }, PRICE_REFRESH_MS)
    if (process.env.NODE_ENV !== "production") (window as any).__avanaSandbox = engine
    return engine
  })()
  enginePromise = booting
  // A failed start is not kept: the next call (Retry) boots again.
  booting.catch(() => {
    if (enginePromise === booting) enginePromise = null
  })
  return booting
}

/** Market reads whose rows carry `lpPriceUsd`; the engine keeps those prices live. */
const LP_PRICED_PATHS = new Set([
  "markets:listMarketSnapshots",
  "markets:listBorrowMarketSnapshots",
  "markets:getMarketSnapshot",
  "detailHydration:getBorrowPoolDetail",
])

/** Pool LP prices from the engine, which reprices pools from live constituent quotes. */
async function livePoolPrices(): Promise<Map<string, number>> {
  const engine = await getSandboxEngine()
  const rows = (await engine.db
    .query("markets")
    .withIndex("by_scope_slug", (q) => q.eq("scope", "pool"))
    .collect()) as Array<{
    slug: string
    priceUsd?: number
  }>
  return new Map(rows.filter((r) => (r.priceUsd ?? 0) > 0).map((r) => [r.slug, r.priceUsd as number]))
}

/** Replace captured `lpPriceUsd` values with the engine's live pool prices. */
function overlayLpPrices(value: any, prices: Map<string, number>): any {
  if (Array.isArray(value)) return value.map((item) => overlayLpPrices(item, prices))
  if (!value || typeof value !== "object") return value
  const out: Record<string, any> = {}
  for (const [key, item] of Object.entries(value)) out[key] = overlayLpPrices(item, prices)
  if (typeof out.lpPriceUsd === "number" && typeof out.slug === "string" && prices.has(out.slug)) {
    out.lpPriceUsd = prices.get(out.slug)
  }
  return out
}

/** Runs a read: engine-backed paths go to the engine, market data to the snapshot. */
export async function runSandboxQuery(ref: unknown, args: Record<string, unknown> = {}): Promise<any> {
  const path = typeof ref === "string" ? ref : getFunctionName(ref)
  if (isSnapshotPath(path) && !isEnginePath(path)) {
    const value = await resolveSnapshotQuery(path, args)
    return LP_PRICED_PATHS.has(path) ? overlayLpPrices(value, await livePoolPrices()) : value
  }
  const engine = await getSandboxEngine()
  return engine.runQuery(path, args)
}

export async function runSandboxMutation(ref: unknown, args: Record<string, unknown> = {}): Promise<any> {
  return (await getSandboxEngine()).runMutation(ref, args)
}

export async function runSandboxAction(ref: unknown, args: Record<string, unknown> = {}): Promise<any> {
  return (await getSandboxEngine()).runAction(ref, args)
}

/** Paths whose answer can change as the visitor transacts (served by the engine). */
const ENGINE_MODULE_PREFIXES = ["sandbox/", "wallet/", "liquidity:", "prices:"]
export function isEnginePath(path: string) {
  return ENGINE_MODULE_PREFIXES.some((prefix) => path.startsWith(prefix))
}

/** Reads that must re-run when engine state changes (engine paths plus live-priced market rows). */
export function isLiveReadPath(path: string) {
  return isEnginePath(path) || LP_PRICED_PATHS.has(path)
}

type Call = <Ref extends FunctionReference>(ref: Ref, args?: FunctionArgs<Ref>) => Promise<FunctionReturnType<Ref>>

/** `ConvexHttpClient` / `useConvex()`-shaped facade over the sandbox backend. */
export const sandboxClient = {
  query: runSandboxQuery as Call,
  mutation: runSandboxMutation as Call,
  action: runSandboxAction as Call,
}
export type SandboxClient = typeof sandboxClient
