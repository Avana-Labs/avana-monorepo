import { describe, expect, it } from "vitest"
import {
  buildCollateralBands,
  tierBand,
  priceAtTick,
  venuePoolHref,
  type CollateralMarketDoc,
} from "@/app/lib/detail-page/collateral-bands"

const POOL = `0x${"ab".repeat(32)}`
const V3_POOL = `0x${"0".repeat(24)}${"cd".repeat(20)}`

const doc = (overrides: Partial<CollateralMarketDoc>): CollateralMarketDoc => ({
  chainId: 1,
  marketId: "7",
  slug: "usdc-usdt-custom",
  kind: "custom-range",
  active: true,
  pool: POOL,
  tokenDecimals: [6, 6],
  bandLower: -100,
  bandUpper: 100,
  suppliedUsd8: "100000000000000",
  ltvBps: 8_000,
  collateralFactorBps: 9_000,
  maxLiquidationBonusBps: 10_500,
  paused: false,
  frozen: false,
  integrationKind: "uniswap-v4",
  ...overrides,
})

// S7-105: a pool listed again routes to its newest Custom range (RiskModule.marketsOf, the highest market id), whatever
// its width; the older market keeps its positions. The section showed the narrowest, which is wrong once a pool is
// listed a third time with a wider range.
describe("the market a tier shows", () => {
  const bands = buildCollateralBands(
    [
      doc({ marketId: "6", slug: "full", kind: "full-range", bandLower: -887272, bandUpper: 887272 }),
      doc({ marketId: "7", slug: "first", bandLower: -10000, bandUpper: 10000 }),
      doc({ marketId: "20", slug: "second", bandLower: -100, bandUpper: 100 }),
      doc({ marketId: "31", slug: "third", bandLower: -5000, bandUpper: 5000 }),
    ],
    { chainId: 1, pool: POOL },
  )

  it("is the pool's newest active Custom range, by market id", () => {
    expect(tierBand(bands, "", "custom")?.slug).toBe("third")
    expect(tierBand(bands.filter((band) => band.slug !== "third"), "", "custom")?.slug).toBe("second")
    expect(tierBand(bands, "", "full")?.slug).toBe("full")
  })

  it("is the wallet's own market when its LP is in an older one, and an active one before a newer inactive one", () => {
    expect(tierBand(bands, "", "custom", "first")?.slug).toBe("first")
    const pending = bands.map((band) => (band.slug === "third" ? { ...band, status: "inactive" as const } : band))
    expect(tierBand(pending, "", "custom")?.slug).toBe("second")
  })
})

describe("collateral bands", () => {
  it("lists a pool's bands, Full range first, with range, terms and capacity", () => {
    const bands = buildCollateralBands(
      [
        doc({}),
        doc({ marketId: "8", slug: "usdc-usdt-full", kind: "full-range", bandLower: -887272, bandUpper: 887272 }),
        doc({ marketId: "9", slug: "other", pool: `0x${"ef".repeat(32)}` }),
      ],
      {
        chainId: 1,
        pool: POOL,
        figures: (slug) => (slug === "usdc-usdt-custom" ? { tvlUsd: 2_000_000, capacityFilledPct: 25 } : null),
        currentTick: -5,
      },
    )
    expect(bands.map((band) => band.marketId)).toEqual(["8", "7"])
    const [full, custom] = bands
    expect(full).toMatchObject({ kind: "full", priceLower: null, priceUpper: null, tvlUsd: 1_000_000 })
    expect(full!.capacityUsedUsd).toBeNull()
    expect(custom).toMatchObject({ kind: "custom", tickLower: -100, tickUpper: 100, tvlUsd: 2_000_000 })
    expect(custom!.priceLower).toBeCloseTo(0.99005, 4)
    expect(custom!.priceUpper).toBeCloseTo(1.01005, 4)
    expect(custom).toMatchObject({ ltv: 0.8, liquidationThreshold: 0.9, liquidationBonus: 0.05 })
    // 25 % of 2M is borrowed against the band; it can carry 80 % of 2M.
    expect(custom).toMatchObject({ capacityUsedUsd: 500_000, capacityRemainingUsd: 1_100_000, priceInside: true })
    expect(custom!.positions).toBeNull()
  })

  it("reads the pool tick, positions and TVL from services/convex when it reports them", () => {
    const [band] = buildCollateralBands([doc({ integrationId: 4 })], {
      chainId: 1,
      pool: POOL,
      report: {
        tick: 250,
        bands: [{ integrationId: 4, marketId: "7", positions: 3, tvlUsd: 42, inRange: false }],
      },
    })
    expect(band).toMatchObject({ positions: 3, tvlUsd: 42, priceInside: false })
  })

  // B17: a Uniswap v2 LP is full range only, so its pool shows no Custom range.
  it("lists only the Full range of a Uniswap v2 pool", () => {
    const bands = buildCollateralBands(
      [
        doc({ integrationKind: "uniswap-v2" }),
        doc({ marketId: "8", slug: "v2-full", kind: "full-range", bandLower: -887272, bandUpper: 887272, integrationKind: "uniswap-v2" }),
      ],
      { chainId: 1, pool: POOL },
    )
    expect(bands.map((band) => band.kind)).toEqual(["full"])
  })

  it("puts the price inside a full range even when the pool's tick is not reported", () => {
    const [full, custom] = buildCollateralBands(
      [doc({ marketId: "8", kind: "full-range", bandLower: -887272, bandUpper: 887272 }), doc({})],
      { chainId: 1, pool: POOL },
    )
    expect(full!.priceInside).toBe(true)
    expect(custom!.priceInside).toBeNull()
  })

  it("prices ticks with the tokens' decimals", () => {
    // WETH (18) / USDC (6) at tick -200000: about 2,063 USDC per WETH.
    expect(priceAtTick(-200_000, 18, 6)).toBeCloseTo(2063.22, 1)
  })

  it("links the pool on its venue, and nowhere on a local chain", () => {
    expect(venuePoolHref("uniswap-v4", 1, POOL)).toBe(`https://app.uniswap.org/explore/pools/ethereum/${POOL}`)
    expect(venuePoolHref("uniswap-v3", 8453, V3_POOL)).toBe(
      `https://app.uniswap.org/explore/pools/base/0x${"cd".repeat(20)}`,
    )
    expect(venuePoolHref("slipstream", 8453, V3_POOL)).toBe(
      `https://aerodrome.finance/liquidity?query=0x${"cd".repeat(20)}`,
    )
    expect(venuePoolHref("uniswap-v4", 31337, POOL)).toBeNull()
    expect(venuePoolHref(undefined, 1, POOL)).toBeNull()
  })
})
