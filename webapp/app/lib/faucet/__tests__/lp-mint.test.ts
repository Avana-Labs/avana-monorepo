import { decodeFunctionData, toFunctionSelector } from "viem"
import { describe, expect, it } from "vitest"
import { lpRows, pickRange, planLp, ticksInBand, type LpManifest } from "../lp-mint"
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
})

describe("lpRows", () => {
  it("keeps a pool's row when its key cannot be read, so its LP is retried and never dropped", async () => {
    const { rpc } = world()
    const busy = { request: async (args: Parameters<typeof rpc.request>[0]) => {
      const data = (args.params?.[0] as { data?: string } | undefined)?.data ?? ""
      if (data.startsWith(toFunctionSelector("poolKey(bytes32)"))) throw new Error("429")
      return rpc.request(args)
    } }
    expect((await lpRows(busy, manifest)).map((row) => row.name)).toEqual((await lpRows(rpc, manifest)).map((row) => row.name))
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
