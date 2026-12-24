import { afterEach, describe, expect, it, vi } from "vitest"
import schema from "../schema"
import { MemoryDatabase, type IndexMap } from "../runtime/db"
import { SandboxEngine } from "../runtime/engine"
import { appendServerRiskSnapshot } from "../sandbox/transactions"
import { MULTIPLY_MARKET_CATALOG } from "@sandbox/app/lib/multiply-system/catalog"
import {
  applyFeedState,
  buildDigest,
  buildFeed,
  DEFAULT_FEED_ALERTS,
  liveLoopHealthFactor,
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
      { title: "Rewards ready to redeem", body: "From your Earn, Borrow and Loop activity", read: false },
      { title: "Swap filled", body: "2,500 USDC → 2,497.10 USDT", read: false },
      { title: "Loop opened", body: "AAVE / GHO", read: true },
      { title: "Deposit confirmed", body: "USDC · $12,000.00", read: true },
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
    // At a 1.50 level (Settings → Alerts), set here: the default is 2.
    const items = buildFeed(
      starterRecords({ transactions: [], tranches: [], loops: [], riskSnapshots: snapshots }),
      NOW + DAY,
      { ...DEFAULT_FEED_ALERTS, healthFactorBelow: 1.5 },
    )
    expect(items.map((item) => [item.kind, (item.createdAt - START) / HOUR, item.body])).toEqual([
      ["health", 2, "Uniswap v2 LPs · 1.42"],
      ["health", 7, "Uniswap v2 LPs · 1.30"],
      ["liquidation-risk", 8, "Uniswap v2 LPs · 1.00"],
      ["health", 10, "Uniswap v2 LPs · 1.02"],
      ["liquidation-risk", 10, "Uniswap v2 LPs · 1.02"],
    ])
    expect(stepHealthAlerts({ health: true, risk: false }, 1.58, 1.5).next.health).toBe(true)
    expect(stepHealthAlerts({ health: true, risk: false }, 1.61, 1.5).next.health).toBe(false)
  })

  it("alerts per Borrow market, so a low market is not hidden by a healthy one on its Spoke", () => {
    const wad = (hf: number) => (BigInt(Math.round(hf * 1e6)) * 10n ** 12n).toString()
    const snapshots: FeedRiskSnapshot[] = [
      {
        at: START + HOUR,
        // The Spoke as a whole reads healthy...
        spokes: [{ spokeId: "uni-v2", healthFactorWad: wad(2.4) }],
        // ...while one of its markets is low.
        markets: [
          { marketSlug: "uni-v2-weth-usdc", healthFactorWad: wad(1.31) },
          { marketSlug: "uni-v2-other", healthFactorWad: wad(3.5) },
        ],
      },
    ]
    const items = buildFeed(starterRecords({ transactions: [], tranches: [], loops: [], riskSnapshots: snapshots }), NOW)
    expect(items).toEqual([expect.objectContaining({ kind: "health", body: "WETH/USDC · 1.31", href: "/portfolio" })])
  })

  it("has no fixed starter health alert; a starter loop's alert follows its live health", () => {
    const healthy = buildFeed(starterRecords(), NOW)
    expect(healthy.some((item) => item.title === "Health factor is low")).toBe(false)
    const low = buildFeed(
      starterRecords({ loops: [{ marketSlug: "aave-gho", status: "open", healthFactor: 1.38, openedAt: START - 5 * DAY, lastUpdatedAt: START }] }),
      NOW,
    )
    expect(low.filter((item) => item.title === "Health factor is low").map((item) => item.body)).toEqual(["AAVE / GHO · 1.38"])
  })

  it("values a loop's health at today's price and the market's liquidation threshold, as Loop does", () => {
    const loop = { marketSlug: "aave-gho", status: "open", healthFactor: 3, openedAt: 0, lastUpdatedAt: 0, collateralAmount: 30, debtValueUsd: 1_000 }
    // AAVE/GHO liquidates at 65%: 30 AAVE x $70 x 0.65 / $1,000.
    expect(liveLoopHealthFactor(loop, 70)).toBeCloseTo(1.365, 6)
    expect(liveLoopHealthFactor({ ...loop, debtValueUsd: 0 }, 70)).toBe("infinity")
    expect(liveLoopHealthFactor({ ...loop, marketSlug: "unknown" }, 70)).toBe(3)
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

  it("follows Settings → Alerts: the health level and which kinds show", () => {
    const alerts = { ...DEFAULT_FEED_ALERTS, healthFactorBelow: 1.5 }
    const kinds = (records: FeedRecords, a: typeof alerts) => buildFeed(records, NOW, a).map((item) => item.kind)
    // Transaction updates and Rewards ready off: only cooldowns and health alerts remain.
    expect(new Set(kinds(starterRecords(), { ...alerts, transactionUpdates: false, rewardsReady: false }))).toEqual(new Set(["cooldown"]))
    // A loop at 1.8 is above a 1.5 level but below a level of 2 (the default).
    const loop = starterRecords({
      transactions: [],
      tranches: [],
      loops: [{ marketSlug: "aave-gho", status: "open", healthFactor: 1.8, openedAt: START, lastUpdatedAt: NOW - HOUR }],
    })
    expect(kinds(loop, alerts)).not.toContain("health")
    expect(kinds(loop, { ...alerts, healthFactorBelow: 2 })).toContain("health")
    expect(kinds(loop, DEFAULT_FEED_ALERTS)).toContain("health")
    // A level set on the loop's own row fires its alert, as the digest names it (one level per position).
    expect(kinds(loop, { ...alerts, positions: [{ key: "loop:aave-gho", below: 2 }] })).toContain("health")
    // Liquidation risk off hides that alert; the health alert still shows.
    const risky = starterRecords({
      transactions: [],
      tranches: [],
      loops: [{ marketSlug: "aave-gho", status: "open", healthFactor: 1.02, openedAt: START, lastUpdatedAt: NOW - HOUR }],
    })
    expect(kinds(risky, alerts)).toContain("liquidation-risk")
    expect(kinds(risky, { ...alerts, liquidationRisk: false })).toEqual(["health"])
    expect(stepHealthAlerts({ health: false, risk: false }, 1.8, 2).health).toBe(true)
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

  it("serves the digest, and previewCritical puts the riskiest position up as a preview", async () => {
    vi.spyOn(Date, "now").mockImplementation(() => NOW)
    const engine = engineWith({
      riskSnapshots: [{ wallet: WALLET, at: NOW - 1000, spokes: [], markets: [{ marketSlug: "wbtc-usdc", healthFactorWad: "1800000000000000000" }] }],
      markets: [{ scope: "pool", slug: "wbtc-usdc", symbol: "WBTC/USDC", name: "WBTC/USDC", chainId: 1, createdAt: 0 }],
    })
    const alerts = { ...DEFAULT_FEED_ALERTS, healthFactorBelow: 1.5 }
    const digest = () => engine.runQuery("wallet/notifications:digest", { wallet: WALLET, alerts }) as Promise<{ critical: { preview?: boolean; subject: string } | null; watch: Array<{ subject: string }> }>
    expect((await digest()).critical).toBeNull()
    expect((await digest()).watch.map((w) => w.subject)).toContain("WBTC/USDC")
    await engine.runMutation("wallet/notifications:previewCritical", { wallet: WALLET, on: true })
    expect((await digest()).critical).toMatchObject({ subject: "WBTC/USDC", preview: true, healthFactor: 1.08 })
    await engine.runMutation("wallet/notifications:previewCritical", { wallet: WALLET, on: false })
    expect((await digest()).critical).toBeNull()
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
    expect(await list()).toEqual([expect.objectContaining({ title: "Deposit confirmed", body: "USDC · $40.00", read: false })])
  })

  it("takes the app's alert settings on list and unreadCount", async () => {
    vi.spyOn(Date, "now").mockImplementation(() => NOW)
    const engine = engineWith({
      transactions: [ledgerRow({ intentId: "withdraw-1", product: "lend", kind: "deposit", marketSlug: "usdc", amountUsd: 500, at: NOW - 60_000 })],
    })
    const off = { ...DEFAULT_FEED_ALERTS, transactionUpdates: false }
    expect(await engine.runQuery("wallet/notifications:list", { wallet: WALLET, limit: 100, alerts: off })).toEqual([])
    expect(await engine.runQuery("wallet/notifications:unreadCount", { wallet: WALLET, alerts: off })).toBe(0)
    expect(await engine.runQuery("wallet/notifications:unreadCount", { wallet: WALLET })).toBe(1)
  })

  it("alerts on a loop from its live health, not the figure stored when it opened", async () => {
    vi.spyOn(Date, "now").mockImplementation(() => NOW)
    const loopRow = {
      wallet: WALLET,
      product: "multiply",
      marketSlug: "aave-gho",
      status: "open",
      collateralAmount: 30,
      debtValueUsd: 1_000,
      healthFactor: 3,
      openedAt: NOW - 5 * DAY,
      lastUpdatedAt: NOW - HOUR,
    }
    const price = (priceUsd: number) => ({ symbol: "aave", llamaId: "coingecko:aave", priceUsd, source: "defillama", status: "fresh", updatedAt: NOW })
    const market = { scope: "multiply", slug: "aave-gho", symbol: "AAVE", name: "AAVE / GHO", chainId: 1, createdAt: 0 }
    const healthAlerts = async (priceUsd: number) => {
      const engine = engineWith({ positions: [loopRow], tokenPrices: [price(priceUsd)], markets: [market] })
      const rows = await engine.runQuery("wallet/notifications:list", { wallet: WALLET })
      return rows.filter((row: { kind: string }) => row.kind === "health").map((row: { body: string }) => row.body)
    }
    expect(await healthAlerts(72)).toEqual(["AAVE / GHO · 1.40"])
    expect(await healthAlerts(200)).toEqual([])
  })

  it("reads a Borrow alert's health at today's LP price and debt, as Portfolio does, not the stored figure", async () => {
    vi.spyOn(Date, "now").mockImplementation(() => NOW)
    const engine = engineWith({
      pools: [{ slug: "pool-a", maxLtvPct: 70, liquidationThresholdPct: 80, lpTokenPriceUsd: 110 }],
      riskSnapshots: [{ wallet: WALLET, at: NOW - 1000, spokes: [], markets: [{ marketSlug: "pool-a", healthFactorWad: "1200000000000000000" }] }],
      walletBorrowBalances: [{ wallet: WALLET, marketId: "pool-a", symbol: "A", amount: 100, valueUsd: 10_000, state: "collateral", updatedAt: NOW }],
    })
    const positionId = engine.db.insertRaw("positions", { wallet: WALLET, product: "borrow", marketSlug: "pool-a", status: "open", openedAt: NOW, lastUpdatedAt: NOW })
    const row = { wallet: WALLET, positionId, marketSlug: "pool-a", updatedAt: NOW }
    engine.db.insertRaw("positionCollateral", { ...row, collateralShares: "0", principalTokenAmount: "0", collateralEnabled: true, collateralValueUsd6: "10000000000" })
    engine.db.insertRaw("positionDebt", { ...row, assetId: "gho", debtSharesUsd6: "6600000000", debtIndexRay: `1${"0".repeat(27)}`, borrowRateWad: "0", principalBorrowedUsd6: "6600000000" })
    const rows = await engine.runQuery("wallet/notifications:list", { wallet: WALLET })
    // 100 LP x $110 x 80% / $6,600.
    expect(rows.filter((item: { kind: string }) => item.kind === "health").map((item: { body: string }) => item.body)).toEqual(["pool-a · 1.33"])
  })

  it("records each Borrow market's own health in the risk history", async () => {
    const engine = engineWith({
      pools: [
        { slug: "pool-a", maxLtvPct: 70, liquidationThresholdPct: 80 },
        { slug: "pool-b", maxLtvPct: 70, liquidationThresholdPct: 80 },
      ],
    })
    const pledge = (marketSlug: string, collateralUsd: number, debtUsd: number) => {
      const positionId = engine.db.insertRaw("positions", {
        wallet: WALLET,
        product: "borrow",
        marketSlug,
        spokeId: "uni-v2",
        status: "open",
        openedAt: NOW,
        lastUpdatedAt: NOW,
      })
      engine.db.insertRaw("positionCollateral", {
        wallet: WALLET,
        positionId,
        marketSlug,
        collateralShares: "0",
        principalTokenAmount: "0",
        collateralEnabled: true,
        collateralValueUsd6: String(collateralUsd * 1_000_000),
        updatedAt: NOW,
      })
      if (debtUsd > 0) {
        engine.db.insertRaw("positionDebt", {
          wallet: WALLET,
          positionId,
          assetId: "uni-v2:gho",
          baseAssetId: "gho",
          marketSlug,
          debtSharesUsd6: "0",
          debtIndexRay: "0",
          borrowRateWad: "0",
          principalBorrowedUsd6: String(debtUsd * 1_000_000),
          updatedAt: NOW,
        })
      }
    }
    pledge("pool-a", 10_000, 6_000)
    pledge("pool-b", 50_000, 0)
    await appendServerRiskSnapshot({ db: engine.db.writer() } as never, WALLET, NOW, "borrow")
    const [snapshot] = await engine.db.writer().query("riskSnapshots").collect()
    // The Spoke reads 60,000 x 0.8 / 6,000 = 8; pool A alone reads 10,000 x 0.8 / 6,000 = 1.33.
    expect(Number(snapshot.spokes[0].healthFactorWad) / 1e18).toBeCloseTo(8, 6)
    expect(snapshot.markets.map((m: { marketSlug: string; healthFactorWad: string }) => [m.marketSlug, Number(m.healthFactorWad) / 1e18])).toEqual([
      ["pool-a", expect.closeTo(4 / 3, 6)],
    ])
  })

  it("serves only the Sandbox wallet's own feed", async () => {
    const engine = engineWith({})
    await expect(
      engine.runQuery("wallet/notifications:list", { wallet: "0x00000000000000000000000000000000000000b0" }),
    ).rejects.toThrow(/WALLET_MISMATCH/)
  })
})

describe("buildDigest", () => {
  const NOW = 1_800_000_000_000
  const base = {
    now: NOW,
    name: null,
    alerts: DEFAULT_FEED_ALERTS,
    supplies: [{ subject: "USDC", slug: "usdc", valueUsd: 10_000, apyPct: 3.65 }],
    loops: [],
    positions: [
      { key: "market:wbtc-usdc", subject: "WBTC/USDC", href: "/actions/repay?market=wbtc-usdc", healthFactor: 1.07, at: NOW },
      { key: "loop:x", subject: "X", href: "/loop/markets/x", healthFactor: 2.4, at: NOW },
    ],
    tranches: [{ id: "t1", marketId: "umbrella:gho", amountUsd6: "500000000", startedAt: NOW - 9e8, endsAt: NOW - 1000, status: "ready", updatedAt: NOW }],
    transactions: [],
    holdings: [{ symbol: "USDT", valueUsd: 800 }],
    lendRates: [
      { symbol: "USDC", slug: "usdc", apyPct: 3.65, prevApyPct: 4.4 },
      { symbol: "USDT", slug: "usdt", apyPct: 4, prevApyPct: 4 },
    ],
    previewUntil: 0,
  }

  it("briefs a day's interest, the best performer and a rate move, and sorts needs by urgency", () => {
    const d = buildDigest(base)
    expect(d.brief.earnedUsd).toBeCloseTo(1, 5)
    expect(d.brief.best?.subject).toBe("USDC")
    expect(d.brief.rateMoves[0]).toMatchObject({ subject: "USDC", ratePct: 3.65, prevRatePct: 4.4 })
    expect(d.needs.map((n) => n.kind)).toEqual(["health-low", "cooldown-ready"])
    expect(d.critical).toMatchObject({ subject: "WBTC/USDC" })
    expect(d.critical?.preview).toBeUndefined()
    expect(d.watch.map((w) => w.kind)).toContain("earn-idle")
    expect(d.watch.find((w) => w.kind === "earn-idle")?.href).toBe("/earn/assets/usdt")
  })

  it("follows a per-position alert level, and previews the riskiest position on demand", () => {
    const calm = { ...base, positions: [{ ...base.positions[0]!, healthFactor: 1.4 }], alerts: { ...DEFAULT_FEED_ALERTS, positions: [{ key: "market:wbtc-usdc", below: 1.25 }] } }
    expect(buildDigest(calm).needs.some((n) => n.kind === "health-low")).toBe(false)
    expect(buildDigest(calm).critical).toBeNull()
    const preview = buildDigest({ ...calm, previewUntil: NOW + 1000 })
    expect(preview.critical).toMatchObject({ subject: "WBTC/USDC", preview: true, healthFactor: 1.08 })
  })

  // Review 23 Dec: "Loop USDC/GHO up to 11.05%" (the catalog's estimate) beside the Loop list's 20.81%.
  it("quotes a loop suggestion at the Loop list's Net APY", () => {
    const usdcLoops = MULTIPLY_MARKET_CATALOG.filter((m) => m.collateralAsset.symbol === "USDC" && m.ui.status === "active")
    expect(usdcLoops.length).toBeGreaterThan(0)
    const pick = usdcLoops[usdcLoops.length - 1]!
    const loopNetApyPct = new Map(usdcLoops.map((m) => [m.id, m.id === pick.id ? 20.81 : 1] as const))
    const d = buildDigest({ ...base, holdings: [{ symbol: "USDC", valueUsd: 5_000 }], loopNetApyPct })
    expect(d.watch.find((w) => w.kind === "loop-fit")).toMatchObject({ id: `loop-fit:${pick.id}`, ratePct: 20.81 })
  })
})
