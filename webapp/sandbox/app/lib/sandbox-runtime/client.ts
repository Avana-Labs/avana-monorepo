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
import { SANDBOX_SESSION_STORAGE_KEY } from "@/app/lib/sandbox-session-key"
import type { EngineSeed, PersistedState } from "@sandbox/app/lib/sandbox-engine/runtime/boot"
import {
  isSnapshotPath,
  resolveSnapshotQuery,
  setSnapshotLedgerDeltas,
} from "@sandbox/app/lib/sandbox-data/snapshot-resolver"
import { canonicalPriceMap, subscribeCanonicalPrices } from "@/app/lib/prices/canonical"
import { purgeLegacyLocalSessionCaches } from "@sandbox/app/lib/safe-local-storage"
import { registryStockPriceIds } from "@sandbox/app/lib/tokens/registry"
import { createIdleSaver, whenIdle, yieldToMain } from "./idle"

export const SANDBOX_WALLET = "0x0000000000000000000000000000000000000a11"

const STORAGE_KEY = SANDBOX_SESSION_STORAGE_KEY
const PRICE_REFRESH_MS = 10 * 60 * 1000
/** A new session opens on the prices its page already shows, which the server may have cached earlier: live ones follow then. */
const NEW_SESSION_REFRESH_MS = 60 * 1000

let enginePromise: Promise<SandboxEngine> | null = null

/** Upper bound on waiting for live prices before a new wallet is funded. */
const BOOT_PRICE_WAIT_MS = 2_500

/**
 * A first visit paints and hydrates before the engine boots, at the browser's first idle moment (at most this long);
 * the screens' first interaction waits for it.
 */
const BOOT_IDLE_TIMEOUT_MS = 3_000
/** The pages whose first screen draws no figure of the session: Swap (the root) and Ask AI. */
const BOOTS_AT_IDLE = /^\/(?:ask(?:\/.*)?)?$/
/** Saving the session copies every table: it waits for changes to settle, then for an idle moment. */
const PERSIST_DEBOUNCE_MS = 2_000
const PERSIST_IDLE_TIMEOUT_MS = 2_000
/** A restored session's first live-price refresh reprices every pool: it waits for an idle moment too. */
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

/** The token prices the page was served with, as engine rows: the quotes `prices:refreshPrices` would fetch again. */
async function pagePriceRows(page: Record<string, number>, now: number) {
  const { TOKEN_LLAMA_IDS, isPlausibleTokenPrice, parseLlamaId } = await import("@sandbox/app/lib/sandbox-engine/prices")
  return Object.entries(TOKEN_LLAMA_IDS).flatMap(([symbol, llamaId]) => {
    const priceUsd = page[symbol.toLowerCase()]
    if (priceUsd === undefined || !isPlausibleTokenPrice(symbol, priceUsd)) return []
    return [
      {
        symbol,
        llamaId,
        ...parseLlamaId(llamaId),
        priceUsd,
        source: "defillama",
        sourceUpdatedAt: now,
        fetchedAt: now,
        snapshotAt: now,
        status: "fresh" as const,
        updatedAt: now,
      },
    ]
  })
}

/**
 * Refresh crypto + stock quotes, then reprice every LP pool from its constituents. The tokens take the app's own live
 * prices, the ones every screen shows, so the engine's figures never drift a few dollars from them; the upstream fetch
 * only fills tokens the app has no price for.
 */
async function refreshLivePrices(engine: SandboxEngine, stocks: Promise<PriceRows> = stockPriceRows(Date.now())) {
  await repriceFrom(engine, appTokenPrices(engine), stocks)
}

async function appTokenPrices(engine: SandboxEngine) {
  const { TOKEN_LLAMA_IDS } = await import("@sandbox/app/lib/sandbox-engine/prices")
  const rows = await pagePriceRows(canonicalPriceMap(), Date.now())
  if (rows.length < Object.keys(TOKEN_LLAMA_IDS).length) await engine.runAction("prices:refreshPrices").catch(() => undefined)
  if (rows.length > 0) await engine.runMutation("prices:upsertPrices", { rows })
}

type PriceRows = Awaited<ReturnType<typeof stockPriceRows>>
const NO_STOCK_ROWS: Promise<PriceRows> = Promise.resolve([])

/** The engine's liquidation pass (sandbox-engine/sandbox/liquidations.ts): every position below a health factor of 1.00. */
const LIQUIDATION_PASS = "sandbox/liquidations:liquidateUnhealthy"

/**
 * Changes after which the pass does not run on its own: its own writes, and a token quote stored before its pools are
 * repriced (half a price move: a debt in ETH repriced beside an ETH pool still at its old price). A refresh runs the
 * pass once the pools are repriced (`repriceFrom`).
 */
const NO_LIQUIDATION_PASS_AFTER = new Set([LIQUIDATION_PASS, "prices:upsertPrices"])

function liquidateUnhealthy(engine: SandboxEngine) {
  return engine.runMutation(LIQUIDATION_PASS, { wallet: SANDBOX_WALLET }).catch(() => undefined)
}

async function repriceFrom(engine: SandboxEngine, tokens: Promise<unknown>, stocks: Promise<PriceRows>) {
  await Promise.allSettled([
    tokens,
    stocks.then((rows) => (rows.length ? engine.runMutation("prices:upsertPrices", { rows }) : undefined)),
  ])
  await engine.runMutation("prices:refreshPoolLpPrices", {}).catch(() => undefined)
  await liquidateUnhealthy(engine)
}

/**
 * A new session's prices before its wallet is funded: the page's own for the tokens, so the wallet does not wait for
 * them to be fetched a second time, and the stock quotes asked for while the engine was still loading.
 */
async function priceNewSession(engine: SandboxEngine, stocks: Promise<PriceRows>) {
  const rows = await pagePriceRows(canonicalPriceMap(), Date.now())
  if (rows.length === 0) return repriceFrom(engine, engine.runAction("prices:refreshPrices"), stocks)
  return repriceFrom(engine, engine.runMutation("prices:upsertPrices", { rows }), stocks)
}

/**
 * A restored session's token prices before its first read: the page's own, as a new session's. Its saved quotes are
 * older than the page's, and every figure the page had drawn moved once they were read.
 */
async function pricePersistedSession(engine: SandboxEngine) {
  const rows = await pagePriceRows(canonicalPriceMap(), Date.now())
  if (rows.length === 0) return
  const { written } = (await engine.runMutation("prices:upsertPrices", { rows })) as { written: number }
  if (written === 0) return
  await engine.runMutation("prices:refreshPoolLpPrices", {}).catch(() => undefined)
  await liquidateUnhealthy(engine)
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

export function getSandboxEngine(): Promise<SandboxEngine> {
  if (typeof window === "undefined") return Promise.reject(new Error("The sandbox engine runs in the browser"))
  if (enginePromise) return enginePromise
  const booting = (async () => {
    const stored = readPersisted()
    const stocks = stored ? null : stockPriceRows(Date.now())
    // Its failure is handled where it is used, which may be seconds later.
    stocks?.catch(() => undefined)
    // A page that draws the session's figures is waiting for them: a busy phone is never idle while it loads, and the
    // wait held every figure back for up to the whole timeout.
    if (BOOTS_AT_IDLE.test(window.location.pathname)) await whenIdle(BOOT_IDLE_TIMEOUT_MS)
    purgeLegacyLocalSessionCaches()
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
      pause: yieldToMain,
      beforeClaim: (fresh) =>
        withTimeout(priceNewSession(fresh, stocks ?? stockPriceRows(Date.now())), BOOT_PRICE_WAIT_MS).then(() => undefined),
    })

    if (persisted) await withTimeout(pricePersistedSession(engine).catch(() => undefined), BOOT_PRICE_WAIT_MS)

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
    // A hidden tab skips the refresh (no price or stock request while nobody looks); the next visible tick catches up.
    const refreshVisible = () => {
      if (document.visibilityState !== "hidden") void refreshPrices()
    }
    // A new session was priced from the page while it booted: asking again at once only repriced every pool a second time.
    if (persisted) void whenIdle(FIRST_REFRESH_IDLE_TIMEOUT_MS).then(refreshPrices)
    else window.setTimeout(refreshVisible, NEW_SESSION_REFRESH_MS)
    window.setInterval(refreshVisible, PRICE_REFRESH_MS)
    // A new app price reprices the engine at once, the stock quotes staying as stored.
    subscribeCanonicalPrices(() => {
      if (document.visibilityState !== "hidden") void refreshLivePrices(engine, NO_STOCK_ROWS).catch(() => undefined)
    })
    if (process.env.NODE_ENV !== "production") (window as any).__avanaSandbox = engine
    // The market figures follow the visitor's own actions: what a restored session already moved, then every
    // change. Set before the change's readers reload (they are subscribed after the engine resolves).
    await yieldToMain()
    await syncLedgerDeltas(engine)
    engine.subscribe(() => void syncLedgerDeltas(engine))
    // A position pushed below a health factor of 1.00 by any change (an action, a repriced pool) is liquidated.
    engine.subscribe((mutation) => {
      if (!NO_LIQUIDATION_PASS_AFTER.has(mutation)) void liquidateUnhealthy(engine)
    })
    bootedEngine = engine
    return engine
  })()
  enginePromise = booting
  // A failed start is not kept: the next call (Retry) boots again.
  booting.catch(() => {
    if (enginePromise === booting) enginePromise = null
  })
  return booting
}

/** The engine once it runs: a market read never waits for it to boot, it only carries what the engine has reported. */
let bootedEngine: SandboxEngine | null = null

/**
 * What the visitor's own actions moved in each market (the engine's `marketLiquidityDeltas`, folded with its
 * compacted baseline), handed to the snapshot so the Hub, Spoke and Loop figures move with them on every page.
 */
async function syncLedgerDeltas(engine: SandboxEngine) {
  try {
    const rows = [
      ...((await engine.db.query("marketLiquidityBaseline").collect()) as any[]),
      ...((await engine.db.query("marketLiquidityDeltas").collect()) as any[]),
    ]
    const deltas = new Map<string, { borrowedDeltaUsd: number; suppliedDeltaUsd: number }>()
    for (const row of rows) {
      const at = deltas.get(row.marketSlug) ?? { borrowedDeltaUsd: 0, suppliedDeltaUsd: 0 }
      deltas.set(row.marketSlug, {
        borrowedDeltaUsd: at.borrowedDeltaUsd + (row.borrowedDeltaUsd ?? 0),
        suppliedDeltaUsd: at.suppliedDeltaUsd + (row.suppliedDeltaUsd ?? 0),
      })
    }
    setSnapshotLedgerDeltas(deltas)
  } catch {
    // The market figures stay as captured.
  }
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
    // After the visitor's own action its readers reload at once: the deltas are read again first.
    if (bootedEngine) await syncLedgerDeltas(bootedEngine)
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
