import { decodeFunctionData, toFunctionSelector } from "viem"
import { describe, expect, it } from "vitest"
import { lpRows, pickRange, planLp, rowOfLine, rowOfMarket, ticksInBand, type LpManifest } from "../lp-mint"
import { FULL, manifest, NPM, SIGNER, TOKEN, UNI_NPM, WALLET, WIDE, world } from "./fixtures"

/** The LP rows a grant picks from, their names, and the ticks a position takes inside its market's Custom range. */

const market = (marketId: string, kind: string, bandLower: number, bandUpper: number, open = true) =>
  ({ marketId, name: "uni-USDC-USDT-100", integrationId: 1, kind, pool: `0x${"0".repeat(64)}`, tokens: [], bandLower, bandUpper, open }) as LpManifest["markets"][number]

describe("ticksInBand", () => {
  it("keeps a tenth of the band free on each side, on the pool's tick spacing", () => {
    expect(ticksInBand({ kind: "custom-range", bandLower: -101, bandUpper: 100 }, 2, 1)).toEqual({ lower: -81, upper: 80 })
    expect(ticksInBand({ kind: "custom-range", bandLower: -100, bandUpper: 100 }, 2, 10)).toEqual({ lower: -80, upper: 80 })
    expect(ticksInBand({ kind: "custom-range", bandLower: 192_000, bandUpper: 213_400 }, 200_123, 200)).toEqual({ lower: 194_200, upper: 211_200 })
  })

  it("goes to the edge of the band on the side the price is near, and refuses a price outside it", () => {
    expect(ticksInBand({ kind: "custom-range", bandLower: -101, bandUpper: 100 }, 95, 1)).toEqual({ lower: -81, upper: 100 })
    expect(ticksInBand({ kind: "custom-range", bandLower: -101, bandUpper: 100 }, -90, 1)).toEqual({ lower: -101, upper: 80 })
    expect(ticksInBand({ kind: "custom-range", bandLower: -101, bandUpper: 100 }, 100, 1)).toBeNull()
    expect(ticksInBand({ kind: "custom-range", bandLower: -101, bandUpper: 100 }, 500, 1)).toBeNull()
  })

  it("takes Full range's own ticks exactly", () => {
    expect(ticksInBand({ kind: "full-range", bandLower: -887_270, bandUpper: 887_270 }, 0, 10)).toEqual({ lower: -887_270, upper: 887_270 })
  })
})

describe("pickRange", () => {
  const full = market("1", "full-range", FULL.lower, FULL.upper)
  const wide = market("2", "custom-range", WIDE.lower, WIDE.upper)
  const narrow = market("201", "custom-range", -101, 100)

  it("takes the pool's one Custom range today, and the new narrow one once it is listed", () => {
    expect(pickRange({ markets: [full, wide] }, 3, 1).market.marketId).toBe("2")
    expect(pickRange({ markets: [full, wide, narrow] }, 3, 1)).toEqual({ market: narrow, lower: -81, upper: 80 })
  })

  it("passes over a range that is closed or does not hold the price", () => {
    expect(pickRange({ markets: [full, wide, { ...narrow, open: false }] }, 3, 1).market.marketId).toBe("2")
    expect(pickRange({ markets: [full, wide, narrow] }, 300, 1).market.marketId).toBe("2")
    expect(pickRange({ markets: [full, narrow] }, 300, 1).market.marketId).toBe("1")
    expect(() => pickRange({ markets: [narrow] }, 300, 1)).toThrow(/no market listed/)
  })

  it("keeps Full range when Get LP asks for it", () => {
    expect(pickRange({ markets: [full, wide, narrow] }, 3, 1, full)).toMatchObject({ lower: FULL.lower, upper: FULL.upper })
  })
})

describe("lpRows", () => {
  it("lists one row per pair of a section, the Loop rows first, named by pair and venue", async () => {
    const rows = await lpRows(world().rpc, manifest)
    expect(rows).toHaveLength(67)
    expect(rows.slice(0, 7).every((row) => row.loop)).toBe(true)
    const pair = rows.filter((row) => row.pair.join("/") === "USDC/DAI").map((row) => row.name)
    expect(pair).toEqual(["USDC / DAI · Uniswap v4 Loop LP", "USDC / DAI · Uniswap v4 LP", "USDC / DAI · Uniswap v3 LP", "USDC / DAI · Uniswap v2 LP"])
    expect(new Set(rows.map((row) => row.name)).size).toBe(rows.length)
  })

  it("keeps a pool's row when its key cannot be read, so its LP is retried and never dropped", async () => {
    const { rpc } = world()
    const busy = { request: async (args: Parameters<typeof rpc.request>[0]) => {
      const data = (args.params?.[0] as { data?: string } | undefined)?.data ?? ""
      if (data.startsWith(toFunctionSelector("poolKey(bytes32)"))) throw new Error("429")
      return rpc.request(args)
    } }
    expect((await lpRows(busy, manifest)).map((row) => row.name)).toEqual((await lpRows(rpc, manifest)).map((row) => row.name))
  })

  it("finds the row of an old record's line and of a Get LP market", async () => {
    const rows = await lpRows(world().rpc, manifest)
    expect(rowOfLine(rows, "Loop univ4-loop-USDC-DAI LP")?.name).toBe("USDC / DAI · Uniswap v4 Loop LP")
    expect(rowOfLine(rows, "Loop LP")?.name).toBe("USDC / USDT · Uniswap v4 Loop LP")
    expect(rowOfLine(rows, "Uniswap v3 LP")?.name).toBe("WETH / USDC · Uniswap v3 LP")
    expect(rowOfLine(rows, "Uniswap v2 LP")?.name).toBe("WETH / USDC · Uniswap v2 LP")
    expect(rowOfLine(rows, "USDC / DAI · Uniswap v3 LP")?.name).toBe("USDC / DAI · Uniswap v3 LP")
    expect(rowOfLine(rows, "Curve LP")).toBeUndefined()
    const wanted = manifest.markets.find((m) => m.name === "univ4-loop-USDC-DAI" && m.kind === "custom-range")!
    expect(rowOfMarket(rows, `${wanted.integrationId}-${wanted.marketId}`)?.row.name).toBe("USDC / DAI · Uniswap v4 Loop LP")
    expect(rowOfMarket(rows, "9-9")).toBeUndefined()
  })
})

describe("planLp", () => {
  it("mints a v3 LP inside the Custom range with margin, for the wallet, with nothing to approve again", async () => {
    const { rpc, state } = world()
    for (const token of [TOKEN.USDC, TOKEN.DAI]) state.allowed.add(`${token}:${SIGNER}:${NPM}`)
    const row = (await lpRows(rpc, manifest)).find((r) => r.name === "USDC / DAI · Uniswap v3 LP")!
    const plan = await planLp(rpc, manifest, row.pools[0]!, SIGNER, WALLET)
    expect(plan.rounds[0]).toEqual([])
    const mint = plan.rounds[1]![0]!
    expect(mint.to).toBe(NPM)
    const { args } = decodeFunctionData({ abi: UNI_NPM, data: mint.data })
    expect(args[0]).toMatchObject({ recipient: WALLET, tickLower: -8_507, tickUpper: 8_521 })
    expect(args[0].tickLower).toBeGreaterThan(WIDE.lower)
    expect(args[0].tickUpper).toBeLessThan(WIDE.upper)
  })

  // S7-105: the band the manifest still names is no longer the one a pledge is routed to.
  it("mints inside the range the chain lists now, even one the manifest does not know yet", async () => {
    const { rpc } = world({ relisted: { lower: -101, upper: 100 } })
    const rows = await lpRows(rpc, manifest)
    const plan = await planLp(rpc, manifest, rows.find((r) => r.name === "USDC / DAI · Uniswap v3 LP")!.pools[0]!, SIGNER, WALLET)
    const { args } = decodeFunctionData({ abi: UNI_NPM, data: plan.rounds[1]![0]!.data })
    expect(args[0]).toMatchObject({ tickLower: -81, tickUpper: 80 })
    const loop = await planLp(rpc, manifest, rows.find((r) => r.name === "USDC / DAI · Uniswap v4 Loop LP")!.pools[0]!, SIGNER, WALLET)
    expect(loop.detail).toContain("on ticks [-81, 80]")
  })

  it("fails the line, to be retried, when the chain cannot say which range is listed", async () => {
    const { rpc } = world()
    const busy = { request: async (args: Parameters<typeof rpc.request>[0]) => {
      const data = (args.params?.[0] as { data?: string } | undefined)?.data ?? ""
      if (data.startsWith(toFunctionSelector("marketsOf(bytes32)"))) throw new Error("429")
      return rpc.request(args)
    } }
    const row = (await lpRows(rpc, manifest)).find((r) => r.name === "USDC / DAI · Uniswap v3 LP")!
    await expect(planLp(busy, manifest, row.pools[0]!, SIGNER, WALLET)).rejects.toThrow("429")
  })

  it("approves once for good when the faucet wallet has not", async () => {
    const { rpc } = world({ approved: false })
    const rows = await lpRows(rpc, manifest)
    const v4 = await planLp(rpc, manifest, rows.find((r) => r.name === "USDC / DAI · Uniswap v4 LP")!.pools[0]!, SIGNER, WALLET)
    expect(v4.rounds[0]!.map((tx) => tx.key?.split(":")[0])).toEqual(["approve", "permit2", "approve", "permit2"])
  })
})
