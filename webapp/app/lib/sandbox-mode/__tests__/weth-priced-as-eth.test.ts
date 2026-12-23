/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeAll, describe, expect, it } from "vitest"
import seed from "@sandbox/app/lib/sandbox-data/engine-seed.json"
import { resolveSnapshotQuery } from "@sandbox/app/lib/sandbox-data/snapshot-resolver"
import { aliasPriceRows, withPriceAliases } from "@sandbox/app/lib/sandbox-engine/priceAliases"
import { bootEngine, PERSIST_VERSION, type PersistedState } from "@sandbox/app/lib/sandbox-engine/runtime/boot"
import type { SandboxEngine } from "@sandbox/app/lib/sandbox-engine/runtime/engine"
import { SANDBOX_WALLET } from "@sandbox/app/lib/sandbox-runtime/client"
import { sandboxBalanceRows } from "@/app/lib/sandbox-mode/wallet-balances"
import { recordedUnitBasis } from "@/app/portfolio-2/tabs/wallet-tab-model"

/**
 * M30: Portfolio 2's Wallet tab showed WETH at "-$2,112.99 · 21.85%" beside ETH at -0.98%. The Umbrella seed recorded
 * the starter wallet's 5 WETH at its $1,934 reference ($9,670) while the claim priced ETH at the live quote, and the
 * provider quoted WETH and ETH as two coins. WETH now quotes as ETH, one for one, and is recorded at that price.
 */

type LiquidRow = { assetId: string; amount: number; valueUsd: number }

let engine: SandboxEngine

const SEEDED = (seed as unknown as { tokenPrices: Array<{ symbol: string; priceUsd: number }> }).tokenPrices

async function priceOf(target: SandboxEngine, symbol: string): Promise<number | undefined> {
  const snapshot = (await target.runQuery("prices:getPriceSnapshot", {})) as {
    prices: Array<{ symbol: string; priceUsd: number }>
  }
  return snapshot.prices.find((row) => row.symbol === symbol)?.priceUsd
}

async function buckets(target: SandboxEngine) {
  return (await target.runQuery("wallet/productBalances:listForWallet", { wallet: SANDBOX_WALLET })) as any
}

async function liquidRow(target: SandboxEngine, assetId: string): Promise<LiquidRow | undefined> {
  return ((await buckets(target)).liquid as LiquidRow[]).find((row) => row.assetId === assetId)
}

async function walletBasis(target: SandboxEngine) {
  return recordedUnitBasis(sandboxBalanceRows(await buckets(target), SANDBOX_WALLET))
}

beforeAll(async () => {
  engine = await bootEngine({ seed: seed as never, wallet: SANDBOX_WALLET })
}, 60_000)

describe("Sandbox: WETH priced as ETH", () => {
  it("quotes WETH at ETH's price, one for one, though the captured quotes differ", async () => {
    const capturedWeth = SEEDED.find((row) => row.symbol === "weth")?.priceUsd
    const capturedEth = SEEDED.find((row) => row.symbol === "eth")?.priceUsd
    expect(capturedEth).toBeGreaterThan(0)
    expect(capturedWeth).not.toBe(capturedEth)
    expect(await priceOf(engine, "eth")).toBe(capturedEth)
    expect(await priceOf(engine, "weth")).toBe(capturedEth)
  })

  it("records the starter WETH at ETH's price, so WETH's cost basis equals ETH's", async () => {
    const eth = (await priceOf(engine, "eth")) ?? 0
    const weth = await liquidRow(engine, "weth")
    // The seed's 5 WETH at ETH's quote, not at the $1,934 reference ($9,670).
    expect(weth?.amount).toBe(5)
    expect(weth?.valueUsd).toBeCloseTo(5 * eth, 6)
    const basis = await walletBasis(engine)
    expect(basis.eth).toBeCloseTo(eth, 6)
    expect(basis.weth).toBeCloseTo(basis.eth ?? 0, 6)
  })

  it("heals a saved session's WETH at the $1,934 reference on reload, keeping the session", async () => {
    const saved = structuredClone(engine.db.dumpTables(engine.db.tableNames())) as Omit<PersistedState, "version">
    const tables = saved.tables as Record<string, any[]>
    const liquid = tables.walletLiquidBalances ?? []
    // What an older build saved: 5 WETH at $9,670 and WETH quoted apart from ETH; plus the session's own progress.
    liquid.find((row) => row.assetId === "weth").valueUsd = 5 * 1_934
    ;(tables.tokenPrices ?? []).find((row) => row.symbol === "weth").priceUsd = 1_652.6775415465709
    const link = liquid.find((row) => row.assetId === "link")
    link.valueUsd = (link.valueUsd / link.amount) * 42
    link.amount = 42
    const gho = { ...(await liquidRow(engine, "gho")) }

    const restored = await bootEngine({
      seed: seed as never,
      wallet: SANDBOX_WALLET,
      persisted: { ...saved, version: PERSIST_VERSION },
    })

    const basket = (tables.sandboxProfiles ?? [])[0]?.basketSnapshot as Array<{
      tokenId: string
      priceUsdAtClaim: number
    }>
    const claimEth = basket.find((leg) => leg.tokenId === "eth")?.priceUsdAtClaim ?? 0
    expect(claimEth).toBeGreaterThan(0)
    const basis = await walletBasis(restored)
    expect(basis.weth).toBeCloseTo(claimEth, 6)
    expect(basis.weth).toBeCloseTo(basis.eth ?? 0, 6)
    expect((await liquidRow(restored, "weth"))?.amount).toBe(5)
    expect(await priceOf(restored, "weth")).toBe(await priceOf(restored, "eth"))
    // Restored, not reseeded: the session's own balances stay, and a seed row off the reference price is untouched.
    expect((await liquidRow(restored, "link"))?.amount).toBe(42)
    // GHO sits on its fixed $1 oracle price, so the heal may stamp it again; its balance and value stay.
    expect({ ...(await liquidRow(restored, "gho")), updatedAt: 0 }).toEqual({ ...gho, updatedAt: 0 })
  }, 60_000)

  it("keeps WETH on ETH's quote through a refresh that quotes them apart", async () => {
    const now = Date.now()
    const quote = (symbol: string, llamaId: string, priceUsd: number) => ({
      symbol,
      llamaId,
      priceUsd,
      confidence: 0.99,
      source: "defillama",
      fetchedAt: now,
      status: "fresh" as const,
      updatedAt: now,
    })
    const wethId = "ethereum:0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2"
    await engine.runMutation("prices:upsertPrices", {
      rows: [quote("weth", wethId, 1_513.2), quote("eth", "coingecko:ethereum", 1_511.4)],
    })
    expect(await priceOf(engine, "eth")).toBe(1_511.4)
    expect(await priceOf(engine, "weth")).toBe(1_511.4)
    // A batch without ETH leaves WETH on ETH's last quote rather than its own.
    await engine.runMutation("prices:upsertPrices", { rows: [quote("weth", wethId, 1_600)] })
    expect(await priceOf(engine, "weth")).toBe(1_511.4)
  })

  it("gives the server price seed and the captured snapshot the same alias", async () => {
    // The snapshot server renders read (WETH captured at $1,652.68, ETH at $1,651.08).
    const captured = (await resolveSnapshotQuery("prices:getPriceSnapshot", {})) as {
      prices: Array<{ symbol: string; priceUsd: number }>
    }
    const capturedPrice = (symbol: string) => captured.prices.find((row) => row.symbol === symbol)?.priceUsd
    expect(capturedPrice("eth")).toBeGreaterThan(0)
    expect(capturedPrice("weth")).toBe(capturedPrice("eth"))
    expect(withPriceAliases({ eth: 1_511.4, weth: 1_513.2, usdc: 1 })).toEqual({ eth: 1_511.4, weth: 1_511.4, usdc: 1 })
    // Without an ETH quote, WETH keeps its own rather than showing as unpriced.
    expect(withPriceAliases({ weth: 1_513.2 })).toEqual({ weth: 1_513.2 })
    expect(
      aliasPriceRows([
        { symbol: "weth", priceUsd: 1_513.2 },
        { symbol: "eth", priceUsd: 1_511.4 },
        { symbol: "usdc", priceUsd: 1 },
      ]),
    ).toEqual([
      { symbol: "eth", priceUsd: 1_511.4 },
      { symbol: "weth", priceUsd: 1_511.4 },
      { symbol: "usdc", priceUsd: 1 },
    ])
  })
})
