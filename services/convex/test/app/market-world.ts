// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// A chain at the size of the Sepolia release (279 markets on 123 pools, 18 borrow Spokes, one Hub), with hourly and
// daily series behind it, and a read counter, so a test can say how many documents and bytes a query reads.

import type { MutationCtx, QueryCtx } from "../../convex/_generated/server"

export const CHAIN = 11155111
export const SIZE = { assets: 30, spokes: 18, debtReserves: 33, pools: 123, markets: 279, loopPools: 20, longHours: 9 * 24, shortHours: 48, days: 100 }

const HOUR = 3_600
const DAY = 86_400
const hexOf = (tag: number, i: number, width = 40) => `0x${tag.toString(16).padStart(2, "0")}${i.toString(16).padStart(width - 2, "0")}`
export const HUB = hexOf(0x11, 0)
const LEND = hexOf(0x22, 0)
const FEES = hexOf(0x44, 0)
export const spokeOf = (j: number) => hexOf(0x55, j)
export const tokenOf = (i: number) => hexOf(0x66, i)
export const poolOf = (p: number) => (p < SIZE.loopPools ? hexOf(0x77, p, 64) : `0x${"0".repeat(24)}${hexOf(0x78, p).slice(2)}`)
export const poolKeyOf = (p: number) => `${CHAIN}:${p < SIZE.loopPools ? poolOf(p) : hexOf(0x78, p)}`
const HOOK = hexOf(0x99, 1)
const LP_VAULT = hexOf(0x99, 2)
const BLOCK = "9000000"
const RAY = 10n ** 27n
const big = (x: bigint | number) => BigInt(x).toString(10)

export const debtReserveOf = (k: number) => ({ spoke: spokeOf(k % SIZE.spokes), reserveId: String(k), asset: k % SIZE.assets })

/** Writes the chain's rows; series end at `now` (unix seconds). */
export async function seedWorld(ctx: MutationCtx, now: number): Promise<void> {
  const hourNow = Math.floor(now / HOUR) * HOUR
  const dayNow = Math.floor(now / DAY) * DAY
  const integrations = [4, 5].map((integrationId) => ({
    integrationId, kind: integrationId === 5 ? "uniswap-v4" : "uniswap-v2", lpVault: integrationId === 5 ? LP_VAULT : hexOf(0x9a, integrationId),
    riskModule: hexOf(0x9b, integrationId), liquidationModule: hexOf(0x9c, integrationId), aaveAdapter: hexOf(0x9d, integrationId), flashloanRepay: hexOf(0x9e, integrationId),
  }))
  const markets = Array.from({ length: SIZE.markets }, (_, m) => {
    const p = m % SIZE.pools
    const spoke = spokeOf(m % SIZE.spokes)
    const debt = Array.from({ length: SIZE.debtReserves }, (_, k) => debtReserveOf(k)).filter((r) => r.spoke === spoke)
    return { m, p, spoke, debt, integrationId: p < SIZE.loopPools ? 5 : 4, marketId: String(m + 1), tokens: [tokenOf(p % SIZE.assets), tokenOf((p * 7 + 1) % SIZE.assets)] }
  })
  await ctx.db.insert("deployments", {
    chainId: CHAIN, chainSlug: "sepolia", hubs: [{ address: HUB, label: "avanaEthereum", tier: 1 }], lendSpokes: [LEND],
    cdpSpokes: Array.from({ length: SIZE.spokes }, (_, j) => ({ address: spokeOf(j), hub: HUB })), integrations,
    markets: markets.map((x) => ({
      marketId: x.marketId, integrationId: x.integrationId, kind: x.m % 2 ? ("custom-range" as const) : ("full-range" as const), name: `pool-${x.p}-${x.m}`,
      pool: poolOf(x.p), spoke: x.spoke, hub: HUB, vaultToken: hexOf(0xa0, x.m), lpOracle: hexOf(0xa1, x.m), reserveId: String(1000 + x.m), tokens: x.tokens,
    })),
    debtReserves: Array.from({ length: SIZE.debtReserves }, (_, k) => ({ spoke: debtReserveOf(k).spoke, reserveId: String(k), fixedPrice: false })),
    external: Array.from({ length: 199 }, (_, i) => ({ group: "tokens", name: `token-${i}`, address: hexOf(0xb0, i), standIn: true })),
    explorerUrl: "https://sepolia.etherscan.io", nativeUsdFeed: hexOf(0xc0, 0), release: "test",
  })
  await ctx.db.insert("hubs", { chainId: CHAIN, hub: HUB, slug: "hub", label: "avanaEthereum", tier: 1, assetCount: SIZE.assets, lendAssetIds: [], lendSpokes: [LEND], cdpSpokes: [], blockNumber: BLOCK, updatedAt: 0 })
  for (let i = 0; i < SIZE.assets; i++) {
    const added = 10_000_000n * 10n ** 6n + BigInt(i) * 12_345n
    const owed = added / BigInt(3 + (i % 5))
    await ctx.db.insert("hubAssets", {
      chainId: CHAIN, hub: HUB, assetId: String(i), slug: `lend-${i}`, underlying: tokenOf(i), decimals: 6, priceUsd8: big(100_000_000 + i * 1_234_567),
      added: big(added), addedShares: big(added), drawn: big(owed), premium: "0", owed: big(owed), liquidity: big(added - owed), deficit: "0", accruedFees: "0",
      drawnIndexRay: big(RAY), drawnRateRay: big((RAY * BigInt(40 + i)) / 1_000n), supplyRateRay: big((RAY * BigInt(12 + i)) / 1_000n),
      utilizationBps: 2_000 + i * 10, liquidityFeeBps: 1_000, feeReceiver: FEES, rateCurve: null,
      lend: { spoke: LEND, reserveId: String(i), paused: false, frozen: false }, lendReserves: [{ spoke: LEND, reserveId: String(i), paused: false, frozen: false }],
      timestamp: now - 600, blockNumber: BLOCK, updatedAt: (now - 600) * 1000,
    })
    for (const [spoke, kind] of [[LEND, "lend"], [FEES, "feeReceiver"]] as const) {
      await ctx.db.insert("hubAssetSpokes", { chainId: CHAIN, hub: HUB, assetId: String(i), spoke, kind, homeHub: hexOf(0, 0), added: kind === "lend" ? big(added) : "0", addedShares: "0", owed: "0", drawnShares: "0", premiumShares: "0", deficit: "0", addCap: "0", drawCap: "0", active: true, halted: false, blockNumber: BLOCK, updatedAt: 0 })
    }
  }
  for (let k = 0; k < SIZE.debtReserves; k++) {
    const r = debtReserveOf(k)
    await ctx.db.insert("hubAssetSpokes", { chainId: CHAIN, hub: HUB, assetId: String(r.asset), spoke: r.spoke, kind: "cdp", homeHub: HUB, added: "0", addedShares: "0", owed: big(1_000_000n * BigInt(k + 1)), drawnShares: "0", premiumShares: "0", deficit: "0", addCap: "0", drawCap: big(5_000_000n * BigInt(k + 1)), active: true, halted: false, blockNumber: BLOCK, updatedAt: 0 })
    await ctx.db.insert("spokeReserves", { chainId: CHAIN, spoke: r.spoke, reserveId: r.reserveId, slug: `asset-${k}`, hub: HUB, assetId: String(r.asset), asset: tokenOf(r.asset), decimals: 6, debtPrice: "100000000", fixedPrice: false, paused: false, frozen: false, borrowable: true, blockNumber: BLOCK, updatedAt: 0 })
  }
  for (const x of markets) {
    await ctx.db.insert("spokeReserves", { chainId: CHAIN, spoke: x.spoke, reserveId: String(1000 + x.m), slug: `collateral-${x.m}`, hub: HUB, assetId: String(1000 + x.m), asset: hexOf(0xa0, x.m), decimals: 18, debtPrice: "0", fixedPrice: false, paused: false, frozen: false, borrowable: false, blockNumber: BLOCK, updatedAt: 0 })
    const supplied = BigInt(50_000 + x.m * 917)
    await ctx.db.insert("markets", {
      chainId: CHAIN, marketId: x.marketId, slug: `pool-${x.m}`, kind: x.m % 2 ? "custom-range" : "full-range", active: true, pool: poolOf(x.p), tokens: x.tokens, tokenDecimals: [6, 18],
      bandLower: x.m % 2 ? -600 - x.m : -887_220, bandUpper: x.m % 2 ? 600 + x.m : 887_220, tickLower: -887_220, tickUpper: 887_220, ammProtocol: hexOf(0xd0, x.integrationId),
      integrationId: x.integrationId, vaultToken: hexOf(0xa0, x.m), vaultDecimals: 18, unitDecimals: 18, name: `pool-${x.p}-${x.m}`, symbol: `av-${x.m}`, lpOracle: hexOf(0xa1, x.m),
      hub: HUB, spoke: x.spoke, reserveId: String(1000 + x.m), hubAssetId: String(1000 + x.m), acceptedPrice: big(200_000_000 + x.m), priceAvailable: true,
      tokenPricesUsd8: ["100000000", "300000000000"], suppliedUnits: big(supplied * 10n ** 18n), suppliedUsd8: big(supplied * 2n * 10n ** 8n),
      ltvBps: 7_500, collateralFactorBps: 8_000, maxLiquidationBonusBps: 10_500, liquidationFeeBps: 1_000, collateralRiskBps: 100 + (x.m % 7) * 50, paused: false, frozen: false,
      liquidation: { targetHealthFactorWad: "1100000000000000000", healthFactorForMaxBonusWad: "950000000000000000", liquidationBonusFactorBps: 5_000 },
      borrow: x.debt.map((r) => ({ reserveId: r.reserveId, borrowRateRay: big((RAY * BigInt(50 + r.asset)) / 1_000n) })), blockNumber: BLOCK, updatedAt: 0,
    })
    for (const r of x.debt) {
      await ctx.db.insert("marketReserveDebt", { chainId: CHAIN, integrationId: x.integrationId, marketId: x.marketId, spoke: r.spoke, reserveId: r.reserveId, debt: big(BigInt(x.m + 1) * 1_000_000n), borrowers: 1 + (x.m % 9), blockNumber: BLOCK, updatedAt: 0 })
    }
  }
  const content = (scope: "lend" | "asset" | "pool" | "spoke" | "token" | "hub", key: string, name: string, extra: object = {}) =>
    ctx.db.insert("marketContent", {
      scope, chainId: CHAIN, key, slug: `${scope}-${key}`, name, description: `${name}: ${"a listed market on the Avana Hub with its own oracle and caps. ".repeat(4)}`,
      risk: { summary: "Moderate.", factors: ["oracle", "amm", "hub", "spoke"].map((id) => ({ id, label: id, level: "moderate" as const, text: `The ${id} risk of ${name}, as listed.` })) },
      contentHash: `0x${"ab".repeat(32)}`, operationId: `0x${"cd".repeat(32)}`, loadedAt: 0, ...extra,
    })
  const visual = (symbol: string) => ({ symbol, shortLabel: symbol.slice(0, 4), bgClassName: "bg-muted", textClassName: "text-foreground", iconUrl: `https://example.com/${symbol}.svg` })
  for (let i = 0; i < SIZE.assets; i++) {
    await content("token", tokenOf(i), `Token ${i}`, { symbol: `TK${i}` })
    await ctx.db.insert("marketVisuals", { scope: "token", chainId: CHAIN, key: tokenOf(i), visuals: [visual(`TK${i}`)] })
    await content("lend", `${HUB}:${i}`, `Lend ${i}`)
  }
  for (let k = 0; k < SIZE.debtReserves; k++) await content("asset", `${debtReserveOf(k).spoke}:${k}`, `Borrow ${k}`)
  for (let j = 0; j < SIZE.spokes; j++) await content("spoke", spokeOf(j), `Spoke ${j}`)
  await content("hub", HUB, "Avana Ethereum Hub")
  for (const x of markets) {
    await content("pool", `${x.integrationId}:${x.marketId}`, `Pool ${x.m}`)
    await ctx.db.insert("marketVisuals", { scope: "pool", chainId: CHAIN, key: `${x.integrationId}:${x.marketId}`, visuals: [visual(`TK${x.p % SIZE.assets}`), visual(`TK${(x.p * 7 + 1) % SIZE.assets}`)] })
  }
  await ctx.db.insert("chainGas", { chainId: CHAIN, baseFeeWei: "1000000000", priorityFeeWei: "1000000", nativeUsd8: "300000000000", blockNumber: BLOCK, blockTime: now - 30, updatedAt: (now - 30) * 1000 })
  await ctx.db.insert("ingestCheckpoints", { chainId: CHAIN, throughBlock: BLOCK, throughBlockHash: "0x", schemaVersion: 1, lastPageHash: "0x", seriesThroughTime: hourNow, updatedAt: 0 })
  for (let p = 0; p < SIZE.loopPools; p++) {
    await ctx.db.insert("loopPools", { chainId: CHAIN, poolId: poolOf(p), hook: HOOK, lpVault: LP_VAULT, feeType: "stable", feeConfig: null, blockNumber: BLOCK, logIndex: p })
  }
  await ctx.db.insert("loopHookApprovals", { chainId: CHAIN, lpVault: LP_VAULT, hook: HOOK, approved: true, blockNumber: BLOCK, logIndex: 0 })
  const series = (scopeKind: string, scopeKey: string, resolution: "hour" | "day", bucketStart: number, values: Record<string, string>, source: "live" | "history" = "live") =>
    ctx.db.insert("series", { chainId: CHAIN, scopeKind, scopeKey, resolution, bucketStart, source, blockNumber: BLOCK, values })
  for (let p = 0; p < SIZE.pools; p++) {
    const hours = p < SIZE.loopPools ? SIZE.longHours : SIZE.shortHours
    for (let h = hours; h >= 0; h--) {
      const t = hourNow - h * HOUR
      const n = BigInt(p * 31 + h * 17 + 1)
      await series("pool", poolKeyOf(p), "hour", t, {
        swaps: big(n % 9n), volume0: big(n * 1_000_003n), volume1: big(n * 7_000_000_000_001n), fees0: big(n * 3_001n), fees1: big(n * 21_000_000_003n),
        liquidity: big(10n ** 15n + n * 99_991n), sqrtPriceX96: big(79_228_162_514_264_337_593_543_950_336n + n * 1_000_000_007n), donations0: big(n % 5n), donations1: big(n % 3n),
      })
      // The pool-history import overlaps the live rows of an hour now and then.
      if (h % 11 === 0) await series("pool", poolKeyOf(p), "hour", t, { swaps: "1", volume0: big(n * 13n), fees0: big(n * 7n), liquidity: big(10n ** 15n) }, "history")
    }
  }
  for (let i = 0; i < SIZE.assets; i++) {
    const key = `${CHAIN}:${HUB}:${i}`
    const values = (n: number) => ({ added: big(10n ** 13n + BigInt(n)), owed: big(10n ** 12n + BigInt(n)), liquidity: big(9n * 10n ** 12n), drawnRateRay: big((RAY * BigInt(40 + i + (n % 13))) / 1_000n), supplyRateRay: big((RAY * BigInt(12 + i)) / 1_000n), utilizationBps: String(2_000 + (n % 50)), priceUsd8: big(100_000_000 + n) })
    for (let h = SIZE.longHours; h >= 0; h--) await series("hubAsset", key, "hour", hourNow - h * HOUR, values(h))
    for (let d = SIZE.days; d >= 1; d--) await series("hubAsset", key, "day", dayNow - d * DAY, values(d * 24))
  }
}

export const WALLET = hexOf(0xee, 1)
export const QUIET_CHAIN = 31337

/** A second served chain with no logs, and 600 Sepolia logs: 300 of them `WALLET`'s, 60 of those its borrows and repays. */
export async function seedLogs(ctx: MutationCtx, now: number): Promise<void> {
  await ctx.db.insert("deployments", { chainId: QUIET_CHAIN, chainSlug: "anvil", hubs: [], lendSpokes: [], cdpSpokes: [], explorerUrl: "", nativeUsdFeed: hexOf(0xc0, 1), release: "test" })
  const kinds = ["AaveSpoke.Supply", "AaveSpoke.Withdraw", "LPVault.Deposit", "Router.Swap"]
  for (let i = 0; i < 600; i++) {
    const mine = i % 2 === 0
    const kind = mine && i % 10 === 0 ? (i % 20 === 0 ? "AaveSpoke.Borrow" : "AaveSpoke.Repay") : kinds[i % 4]!
    await ctx.db.insert("ingestedLogs", {
      key: `${CHAIN}:0x${i.toString(16).padStart(64, "0")}:0`, chainId: CHAIN, kind, blockNumber: String(9_000_000 + i), blockHash: `0x${"aa".repeat(32)}`, txHash: `0x${i.toString(16).padStart(64, "0")}`,
      logIndex: 0, address: spokeOf(i % SIZE.spokes), at: (now - 600 + i) * 1000, wallet: mine ? WALLET : hexOf(0xef, i),
      args: { user: hexOf(0xf0, 1), reserveId: "1", drawnShares: String(1_000_000 + i), drawnAmount: String(1_000_000 + i), premiumDelta: "0", amount: String(5_000_000 + i) },
    })
  }
}

export interface Reads {
  docs: number
  bytes: number
  readonly tables: Record<string, number>
  readonly tableBytes: Record<string, number>
}

/** A context whose database reads are counted: documents returned, and their size as JSON. */
export function counted<C extends QueryCtx>(ctx: C): { ctx: C; reads: Reads } {
  const reads: Reads = { docs: 0, bytes: 0, tables: {}, tableBytes: {} }
  const note = (table: string, docs: readonly unknown[]) => {
    for (const d of docs) {
      if (d === null || d === undefined) continue
      const size = JSON.stringify(d).length
      reads.docs += 1
      reads.bytes += size
      reads.tables[table] = (reads.tables[table] ?? 0) + 1
      reads.tableBytes[table] = (reads.tableBytes[table] ?? 0) + size
    }
  }
  const wrap = (table: string, q: object): object =>
    new Proxy(q, {
      get(target, prop) {
        const value = (target as Record<PropertyKey, unknown>)[prop]
        if (typeof value !== "function") return value
        const fn = value as (...a: unknown[]) => unknown
        if (prop === "collect" || prop === "take") return async (...a: unknown[]) => { const r = (await fn.apply(target, a)) as unknown[]; note(table, r); return r }
        if (prop === "first" || prop === "unique") return async () => { const r = await fn.apply(target, []); note(table, [r]); return r }
        if (prop === "paginate") return async (...a: unknown[]) => { const r = (await fn.apply(target, a)) as { page: unknown[] }; note(table, r.page); return r }
        if (prop === Symbol.asyncIterator) {
          return () => {
            const it = fn.apply(target, []) as AsyncIterator<unknown>
            return { next: async () => { const n = await it.next(); if (!n.done) note(table, [n.value]); return n }, [Symbol.asyncIterator]() { return this } }
          }
        }
        return (...a: unknown[]) => wrap(table, fn.apply(target, a) as object)
      },
    })
  const db = new Proxy(ctx.db, {
    get(target, prop) {
      if (prop === "query") return (table: string) => wrap(table, target.query(table as never))
      if (prop === "get") return async (id: never) => { const r = await target.get(id); note("get", [r]); return r }
      const value = (target as unknown as Record<PropertyKey, unknown>)[prop]
      return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value
    },
  })
  return { ctx: { ...ctx, db } as C, reads }
}

export const kb = (bytes: number) => `${(bytes / 1024).toFixed(0)} KB`
