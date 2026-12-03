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
