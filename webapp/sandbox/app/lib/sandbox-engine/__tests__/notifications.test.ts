import { afterEach, describe, expect, it, vi } from "vitest"
import schema from "../schema"
import { MemoryDatabase, type IndexMap } from "../runtime/db"
import { SandboxEngine } from "../runtime/engine"
import {
  applyFeedState,
  buildFeed,
  stepHealthAlerts,
  type FeedNames,
  type FeedRecords,
  type FeedRiskSnapshot,
  type FeedTransaction,
} from "../wallet/notifications"

const HOUR = 3_600_000
const DAY = 24 * HOUR
const NOW = Date.UTC(2026, 11, 2, 12)
/** The session opened two hours before NOW. */
const START = NOW - 2 * HOUR
const WALLET = "0x0000000000000000000000000000000000000a11"

const NAMES: Record<string, string> = {
  "lend:usdc": "USDC",
  "pool:uni-v2-weth-usdc": "WETH/USDC",
  "asset:uni-v2:gho": "GHO",
  "multiply:aave-gho": "AAVE / GHO",
}
const names: FeedNames = {
  market: (scope, slug) => NAMES[`${scope}:${slug}`],
  spoke: (spokeId) => (spokeId === "uni-v2" ? "Uniswap v2 LPs" : undefined),
}

function tx(row: Partial<FeedTransaction> & Pick<FeedTransaction, "id" | "product" | "kind" | "at">): FeedTransaction {
  return { status: "success", amountUsd: 1_000, ...row }
}

function starterRecords(overrides: Partial<FeedRecords> = {}): FeedRecords {
  return {
    transactions: [
      tx({
        id: "t1",
        intentId: "onboarding-pool-uni-v2-weth-usdc",
        product: "borrow",
        kind: "deposit",
        marketSlug: "uni-v2-weth-usdc",
        amountUsd: 18_240,
        at: START - 16 * DAY,
      }),
      tx({ id: "t2", intentId: "onboarding-lend-usdc", product: "lend", kind: "deposit", marketSlug: "usdc", amountUsd: 12_000, at: START - 10 * DAY }),
      tx({ id: "t3", intentId: "onboarding-multiply-aave-gho", product: "multiply", kind: "multiply", marketSlug: "aave-gho", at: START - 5 * DAY }),
      tx({ id: "t4", intentId: "seed-umbrella-gho", product: "umbrella", kind: "stake", marketSlug: "gho", amountUsd: 5_000, at: START }),
      tx({
        id: "t5",
        intentId: "borrow-1",
        product: "borrow",
        kind: "borrow",
        marketSlug: "uni-v2-weth-usdc",
        assetId: "uni-v2:gho",
        amountUsd: 8_900,
        at: NOW - 30 * 60_000,
      }),
      tx({
        id: "t6",
        intentId: "swap-1",
        product: "swap",
        kind: "swap",
        swapInputSymbol: "ETH",
        swapOutputSymbol: "USDC",
        swapInputAmount: 0.5,
        swapOutputAmount: 1_925.4,
        at: NOW - 10 * 60_000,
      }),
    ],
    tranches: [
      {
        id: "c1",
        marketId: "gho",
        amountUsd6: "2500000000",
        startedAt: START - 11 * DAY,
        endsAt: START + 9 * DAY,
        status: "cooling",
        updatedAt: START,
      },
    ],
    riskSnapshots: [],
    loops: [{ marketSlug: "aave-gho", status: "open", healthFactor: 3, openedAt: START - 5 * DAY, lastUpdatedAt: START }],
    names,
    ...overrides,
  }
}

describe("Sandbox notification feed", () => {
  it("opens with the starter history and adds one item per action", () => {
    const rows = applyFeedState(buildFeed(starterRecords(), NOW), null)
    expect(rows.map(({ title, body, read }) => ({ title, body, read }))).toEqual([
      { title: "Swap filled", body: "0.5 ETH → 1,925.4 USDC", read: false },
      { title: "Borrow confirmed", body: "GHO · WETH/USDC · $8,900.00", read: false },
      { title: "Rewards ready to redeem", body: "From your Lend, Borrow and Loop activity", read: false },
      { title: "Swap filled", body: "2,500 USDC → 2,497.10 USDT", read: false },
      { title: "Health factor is low", body: "AAVE / GHO · 1.46", read: true },
      { title: "Loop opened", body: "AAVE / GHO", read: true },
      { title: "Supply confirmed", body: "USDC · $12,000.00", read: true },
      { title: "Cooldown started", body: "GHO · $2,500.00", read: true },
      { title: "Position pledged", body: "WETH/USDC · $18,240.00", read: true },
    ])
    expect(rows.find((row) => row.title === "Borrow confirmed")).toMatchObject({ id: "tx:t5", category: "borrow", href: "/borrow" })
    expect(rows.find((row) => row.title === "Rewards ready to redeem")).toMatchObject({ kind: "rewards-ready", category: "rewards" })
  })

  it("dates the session from its demo fixtures, past a starter row dated after the claim", () => {
    const records = starterRecords()
    const lateLoop = tx({
      id: "t7",
      intentId: "onboarding-multiply-late",
      product: "multiply",
      kind: "multiply",
      marketSlug: "aave-gho",
      at: NOW - 5 * 60_000,
    })
    const rows = applyFeedState(buildFeed({ ...records, transactions: [...records.transactions, lateLoop] }, NOW), null)
    expect(rows.find((row) => row.id === "tx:t5")?.read).toBe(false)
    expect(rows.find((row) => row.id === "tx:t7")?.read).toBe(true)
  })

  it("names loop changes, failures and Umbrella actions", () => {
    const rows = applyFeedState(
      buildFeed(
        starterRecords({
          transactions: [
            tx({ id: "a", product: "multiply", kind: "multiply", marketSlug: "aave-gho", multiplierBefore: 1.5, multiplierAfter: 2.5, at: NOW - 4000 }),
            tx({ id: "b", product: "multiply", kind: "deleverage", marketSlug: "aave-gho", multiplierBefore: 2.5, multiplierAfter: 2, at: NOW - 3000 }),
            tx({ id: "c", product: "multiply", kind: "close", marketSlug: "aave-gho", status: "failed", at: NOW - 2000 }),
            tx({ id: "d", product: "umbrella", kind: "startCooldown", marketSlug: "gho", at: NOW - 1500 }),
            tx({ id: "e", product: "umbrella", kind: "unstake", marketSlug: "usdc", amountUsd: 250, at: NOW - 1000 }),
            tx({ id: "f", product: "swap", kind: "swap", status: "pending", at: NOW - 500 }),
          ],
          tranches: [],
          loops: [],
        }),
        NOW,
      ),
      null,
    )
    expect(rows.map(({ title, body, kind }) => ({ title, body, kind }))).toEqual([
      { title: "Unstake confirmed", body: "USDC · $250.00", kind: "tx" },
      { title: "Transaction failed", body: "AAVE / GHO", kind: "tx-failed" },
      { title: "Loop deleveraged", body: "AAVE / GHO · 2.5× → 2.0×", kind: "tx" },
      { title: "Loop increased", body: "AAVE / GHO · 1.5× → 2.5×", kind: "tx" },
    ])
  })

  it("tells when a cooldown ends, unless the tranche was gone before", () => {
    const later = START + 10 * DAY
    const ready = applyFeedState(buildFeed(starterRecords(), later), null)
    expect(ready[0]).toMatchObject({ title: "Cooldown complete", body: "GHO · $2,500.00", createdAt: START + 9 * DAY, read: false })

    const consumed = starterRecords({
      tranches: [{ ...starterRecords().tranches[0], status: "consumed", updatedAt: START + DAY }],
    })
    expect(buildFeed(consumed, later).some((item) => item.title === "Cooldown complete")).toBe(false)
  })

  it("alerts on crossing below the alert levels and again only after health recovers", () => {
    const wad = (hf: number | null) => (hf === null ? null : (BigInt(Math.round(hf * 1e6)) * 10n ** 12n).toString())
    const health = [1.8, 1.42, 1.45, 1.55, 1.48, 1.7, 1.3, 1.0, null, 1.02]
    const snapshots: FeedRiskSnapshot[] = health.map((hf, index) => ({
      at: START + (index + 1) * HOUR,
      spokes: [{ spokeId: "uni-v2", healthFactorWad: wad(hf) }],
    }))
    const items = buildFeed(starterRecords({ transactions: [], tranches: [], loops: [], riskSnapshots: snapshots }), NOW + DAY)
    expect(items.map((item) => [item.kind, (item.createdAt - START) / HOUR, item.body])).toEqual([
      ["health", 2, "Uniswap v2 LPs · 1.42"],
      ["health", 7, "Uniswap v2 LPs · 1.30"],
      ["liquidation-risk", 8, "Uniswap v2 LPs · 1.00"],
      ["health", 10, "Uniswap v2 LPs · 1.02"],
      ["liquidation-risk", 10, "Uniswap v2 LPs · 1.02"],
    ])
    expect(stepHealthAlerts({ health: true, risk: false }, 1.58).next.health).toBe(true)
    expect(stepHealthAlerts({ health: true, risk: false }, 1.61).next.health).toBe(false)
  })

  it("alerts on an open loop below the alert level", () => {
    const items = buildFeed(
      starterRecords({
        transactions: [],
        tranches: [],
        loops: [{ marketSlug: "aave-gho", status: "open", healthFactor: 1.32, openedAt: START, lastUpdatedAt: NOW - HOUR }],
      }),
      NOW,
    )
    expect(items).toEqual([
      expect.objectContaining({ kind: "health", title: "Health factor is low", body: "AAVE / GHO · 1.32", href: "/loop" }),
    ])
  })

  it("applies single reads, Mark all read and Clear All", () => {
    const items = buildFeed(starterRecords(), NOW)
    const unread = (state: Parameters<typeof applyFeedState>[1]) =>
      applyFeedState(items, state)
        .filter((row) => !row.read)
        .map((row) => row.id)
    expect(unread(null)).toEqual(["tx:t6", "tx:t5", `history:${START}:rewards`, `history:${START}:fill`])
    expect(unread({ readIds: ["tx:t6"], readThrough: 0, clearedThrough: 0 })).toEqual([
      "tx:t5",
      `history:${START}:rewards`,
      `history:${START}:fill`,
    ])
    expect(unread({ readIds: [], readThrough: NOW - 20 * 60_000, clearedThrough: 0 })).toEqual(["tx:t6"])
    expect(applyFeedState(items, { readIds: [], readThrough: 0, clearedThrough: START }).map((row) => row.id)).toEqual([
      "tx:t6",
      "tx:t5",
    ])
  })
})

describe("Sandbox notification functions", () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  function engineWith(tables: Record<string, Record<string, unknown>[]>) {
    const indexes: IndexMap = {}
    for (const [table, definition] of Object.entries(schema.tables)) {
      indexes[table] = (definition as { indexes: Record<string, string[]> }).indexes
    }
    const db = new MemoryDatabase(indexes)
    for (const [table, rows] of Object.entries(tables)) for (const row of rows) db.insertRaw(table, row)
    return new SandboxEngine(db, WALLET)
  }

  const ledgerRow = (row: Record<string, unknown>) => ({
    wallet: WALLET,
    status: "success",
    requestedAmountUsd6: "0",
    executedAmountUsd6: "0",
    simulated: true,
    syntheticTxHash: `hash-${String(row.intentId)}`,
    ...row,
  })

  it("serves list, unreadCount, markRead, markAllRead and clearAll under the backend's names", async () => {
    let now = NOW
    vi.spyOn(Date, "now").mockImplementation(() => now)
    const engine = engineWith({
      transactions: [
        ledgerRow({ intentId: "onboarding-lend-usdc", product: "lend", kind: "deposit", marketSlug: "usdc", amountUsd: 12_000, at: NOW - 10 * DAY }),
        ledgerRow({ intentId: "withdraw-1", product: "lend", kind: "withdraw", marketSlug: "usdc", amountUsd: 500, at: NOW - 60_000 }),
      ],
      markets: [{ scope: "lend", slug: "usdc", symbol: "USDC", name: "USD Coin", chainId: 1, createdAt: 0 }],
    })
    const list = () => engine.runQuery("wallet/notifications:list", { wallet: WALLET, limit: 100 })
    const unread = () => engine.runQuery("wallet/notifications:unreadCount", { wallet: WALLET })

    const rows = await list()
    expect(rows[0]).toMatchObject({ category: "earn", kind: "tx", title: "Withdrawal confirmed", body: "USDC · $500.00", read: false })
    expect(await unread()).toBe(3)

    await engine.runMutation("wallet/notifications:markRead", { wallet: WALLET, ids: [rows[0].id] })
    expect((await list())[0].read).toBe(true)
    expect(await unread()).toBe(2)

    await engine.runMutation("wallet/notifications:markAllRead", { wallet: WALLET })
    expect(await unread()).toBe(0)

    now += 1_000
    await engine.runMutation("wallet/notifications:clearAll", { wallet: WALLET })
    expect(await list()).toEqual([])

    // Actions after Clear All still arrive, unread.
    now += 1_000
    engine.db.insertRaw(
      "transactions",
      ledgerRow({ intentId: "supply-2", product: "lend", kind: "deposit", marketSlug: "usdc", amountUsd: 40, at: now }),
    )
    expect(await list()).toEqual([expect.objectContaining({ title: "Supply confirmed", body: "USDC · $40.00", read: false })])
  })

  it("serves only the Sandbox wallet's own feed", async () => {
    const engine = engineWith({})
    await expect(
      engine.runQuery("wallet/notifications:list", { wallet: "0x00000000000000000000000000000000000000b0" }),
    ).rejects.toThrow(/WALLET_MISMATCH/)
  })
})
