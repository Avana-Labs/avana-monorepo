import { describe, expect, it } from "vitest"
import type { BorrowPoolRow } from "@/app/lib/borrow-market-rows"
import type { BorrowAccountState } from "@/app/lib/borrow-system/model/types"
import {
  bandFiguresFromRows,
  bandForAction,
  canonicalBandSlug,
  groupBorrowPoolRows,
  poolBandSlugs,
  poolNftOptions,
} from "@/app/lib/borrow-system/pool-groups"
import { feeTierLabel } from "@/app/lib/borrow-system/fee-tier"
import { CHAIN_MARKETS, WALLET, chainBorrowState } from "./borrow-account-fixtures"

const POOL = `0x${"ab".repeat(32)}`
const docs = [
  { chainId: 1, slug: "custom", marketId: "8", kind: "custom-range" as const, pool: POOL },
  { chainId: 1, slug: "full", marketId: "7", kind: "full-range" as const, pool: POOL },
  { chainId: 1, slug: "other", marketId: "9", kind: "full-range" as const, pool: `0x${"cd".repeat(32)}` },
]

const row = (id: string, overrides: Partial<BorrowPoolRow> = {}) =>
  ({
    id,
    name: "USDC / USDT",
    feeTier: id === "custom" ? "Custom range" : "Full range",
    tvlUsd: 100,
    ltv: 80,
    availableUsd: 1_000,
    capacityFilledPct: 10,
    collateralExampleUsd: 0,
    aprMin: 5,
    aprMax: 5,
    ...overrides,
  }) as BorrowPoolRow

describe("Borrow pool groups", () => {
  it("names a pool's bands canonical first", () => {
    expect(poolBandSlugs("custom", docs)).toEqual(["full", "custom"])
    expect(canonicalBandSlug("custom", docs)).toBe("full")
    expect(canonicalBandSlug("unlisted", docs)).toBe("unlisted")
  })

  it("lists one row per pool: TVL summed, LTV up to the best band, capacity weighted by TVL", () => {
    const rows = groupBorrowPoolRows(
      [
        row("custom", { tvlUsd: 300, ltv: 90, capacityFilledPct: 20, aprMin: 12, aprMax: 12 }),
        row("full"),
        row("other"),
      ],
      docs,
    )
    expect(rows.map((entry) => entry.id)).toEqual(["full", "other"])
    expect(rows[0]).toMatchObject({ tvlUsd: 400, ltv: 90, availableUsd: 1_000, feeTier: "", aprMin: 5 })
    expect(rows[0]!.capacityFilledPct).toBeCloseTo(17.5, 9)
    expect(rows[1]!.feeTier).toBe("Full range")
    // S7-12: the row names every band market it stands for, so a wallet's LP in any of them counts.
    expect(rows[0]!.bandIds).toEqual(["full", "custom"])
    expect(rows[1]!.bandIds).toBeUndefined()
  })

  // S7-105: a pool listed again has two Custom range markets. It is still one row, and it stands for all three markets,
  // so collateral and a wallet's LP in the older market keep counting.
  it("keeps a pool with an older and a newer Custom range as one row over all its markets", () => {
    const relisted = [...docs, { chainId: 1, slug: "newer", marketId: "12", kind: "custom-range" as const, pool: POOL }]
    const rows = groupBorrowPoolRows([row("custom", { tvlUsd: 300 }), row("newer", { tvlUsd: 50 }), row("full"), row("other")], relisted)
    expect(rows.map((entry) => entry.id)).toEqual(["full", "other"])
    expect(rows[0]!.tvlUsd).toBe(450)
    expect(rows[0]!.bandIds).toEqual(["full", "custom", "newer"])
    expect(canonicalBandSlug("newer", relisted)).toBe("full")
  })

  it("gives each band its own Borrow row's figures, and a band without a row its pool's only when asked", () => {
    const rows = [row("full", { tvlUsd: 100, capacityFilledPct: 40 }), row("other", { capacityFilledPct: 5 })]
    // A chain lists every band as a row: a missing one has no figures rather than another band's.
    const chain = bandFiguresFromRows(rows, docs)
    expect(chain("full")).toEqual({ tvlUsd: 100, capacityFilledPct: 40 })
    expect(chain("custom")).toBeNull()
    // The Sandbox lists one row per pool: its Custom band reads the pool's capacity filled, never the pool's TVL.
    const sandbox = bandFiguresFromRows(rows, docs, { poolRowFallback: true })
    expect(sandbox("custom")).toEqual({ capacityFilledPct: 40 })
    expect(sandbox("unlisted")).toBeNull()
  })

  it("runs an action in the band of the NFT it acts on", () => {
    const account = {
      walletLpBalancesUsd6: { custom: 5_000_000n, full: 1_000_000n },
      collateralPositions: [{ id: "p", positionKey: `0x${"0".repeat(63)}a`, marketId: "custom" }],
    } as unknown as BorrowAccountState
    const options = poolNftOptions(account, ["full", "custom"])
    // C15: the unpledged LP largest first.
    expect(options.map((option) => [option.source, option.marketId])).toEqual([
      ["pledged", "custom"],
      ["wallet", "custom"],
      ["wallet", "full"],
    ])
    // Pledge: the largest unpledged LP; remove: the pledged NFT's recorded market; a picked NFT wins.
    expect(bandForAction("supply", options, ["full", "custom"])).toBe("custom")
    expect(bandForAction("remove", options, ["full", "custom"])).toBe("custom")
    expect(bandForAction("supply", options, ["full", "custom"], "wallet:full")).toBe("full")
    expect(bandForAction("claim", [], ["full", "custom"])).toBe("full")
  })

  it("C15 lists the pledged NFTs largest first with their value, so Remove, Collect fees and Increase open on it", () => {
    const state = chainBorrowState()
    const bands = [CHAIN_MARKETS.small.slug, CHAIN_MARKETS.large.slug]
    const options = poolNftOptions(state.accounts[WALLET], bands, state.markets)
    const pledged = options.filter((option) => option.source === "pledged")
    expect(pledged.map((option) => option.marketId)).toEqual([CHAIN_MARKETS.large.slug, CHAIN_MARKETS.small.slug])
    expect(pledged.map((option) => Number(option.valueUsd6) / 1e6)).toEqual([20_000, 5_000])
    for (const kind of ["remove", "claim", "increase"] as const) {
      expect(bandForAction(kind, options, bands)).toBe(CHAIN_MARKETS.large.slug)
    }
    // A band the wallet holds nothing in is never listed.
    expect(poolNftOptions(state.accounts[WALLET], [CHAIN_MARKETS.empty.slug], state.markets)).toEqual([])
  })
})

// Sepolia (3 Dec 2026): a chain lists a pool per fee tier of a pair on a Spoke ("uni-USDC-USDS-100" and "-500"), each
// with a Full range and a Custom band. The Borrow list showed USDC / USDS twice; it is one market, its fee tiers inside.
describe("Borrow pairs with a pool per fee tier", () => {
  const SPOKE = "0x96cf5c8e409482ea4a5b64f31ec4f6c200a8888e"
  const OTHER_SPOKE = "0xf024020125e24161d0163b58bf1077c7b6c5296f"
  const USDC = "0x8568AB70011E5ffec977259DB83aa249e48412A0"
  const USDS = "0x86f7daf0166a8cf5e9d1b85059c6948f336ee09c"
  const LOW = `0x${"01".repeat(32)}`
  const HIGH = `0x${"05".repeat(32)}`
  type Kind = "full-range" | "custom-range"
  const band = (slug: string, marketId: string, kind: Kind, pool: string, fee: number, spoke = SPOKE) => ({
    chainId: 11155111,
    slug,
    marketId,
    kind,
    pool,
    spoke,
    tokens: [USDC, USDS],
    name: `uni-USDC-USDS-${fee}`,
  })
  const pairDocs = [
    band("high-custom", "36", "custom-range", HIGH, 500),
    band("high-full", "35", "full-range", HIGH, 500),
    band("low-custom", "34", "custom-range", LOW, 100),
    band("low-full", "33", "full-range", LOW, 100),
    // The same pair on another Spoke is another market.
    band("other-spoke", "37", "full-range", `0x${"09".repeat(32)}`, 100, OTHER_SPOKE),
  ]

  it("names every band of every pool of the pair, the lowest Full range first", () => {
    expect(poolBandSlugs("high-custom", pairDocs)).toEqual(["low-full", "high-full", "low-custom", "high-custom"])
    expect(canonicalBandSlug("high-full", pairDocs)).toBe("low-full")
    expect(poolBandSlugs("other-spoke", pairDocs)).toEqual(["other-spoke"])
  })

  it("lists the pair once with its fee tiers, apart from the same pair on another Spoke", () => {
    const ids = ["low-full", "low-custom", "high-full", "high-custom", "other-spoke"]
    const rows = groupBorrowPoolRows(
      ids.map((id) => row(id, { name: "USDC / USDS" })),
      pairDocs,
    )
    expect(rows.map((entry) => entry.id)).toEqual(["low-full", "other-spoke"])
    expect(rows[0]).toMatchObject({ tvlUsd: 400, feeTier: "0.01% · 0.05%" })
    // A lone band reads its pool's fee tier rather than its band.
    expect(rows[1]!.feeTier).toBe("0.01%")
  })

  it("reads a band market's fee tier from the end of its name", () => {
    const names = ["uni-USDC-USDS-100", "uni-WETH-USDC-500", "uni-AAVE-WETH-3000", "uni-LINK-WETH-10000"]
    expect(names.map((name) => feeTierLabel({ name }))).toEqual(["0.01%", "0.05%", "0.3%", "1%"])
    expect(feeTierLabel({ name: "sandbox-pool" })).toBeNull()
    expect(feeTierLabel({})).toBeNull()
  })

  it("keeps the Sandbox's bands, which name no Spoke or tokens, grouped by pool", () => {
    expect(poolBandSlugs("custom", docs)).toEqual(["full", "custom"])
  })
})
