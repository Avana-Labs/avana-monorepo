import { decodeFunctionData } from "viem"
import { describe, expect, it } from "vitest"
import { ChainRefused, REAL_ASSET_CHAIN_IDS } from "../chain"
import { grantLines, marketLpLine, marketLpRef } from "../grant"
import { CHAIN_ID, grantOptions, manifest, SIGNER, SYMBOLS, UNI_NPM, WALLET, world } from "./fixtures"

/** What a grant is made of and how each line is planned, against a mocked chain (fixtures.ts). */

const LANE = world().wallets.address(1)

describe("grantLines", () => {
  it("gives half the tokens, half of every section's LPs and a stake, the first share with a Loop LP and another", async () => {
    const { first, rest } = (await grantLines(grantOptions(world()))).shares(WALLET)
    const tokens = first.filter((line) => line.startsWith("token "))
    expect(tokens.length).toBeGreaterThanOrEqual(7)
    expect(tokens.length).toBeLessThan(SYMBOLS.length)
    const early = first.filter((line) => line.endsWith(" LP"))
    expect(early.map((line) => line.endsWith("Uniswap v4 Loop LP"))).toEqual([true, false])
    const lps = [...early, ...rest.filter((line) => line.endsWith(" LP"))]
    expect(lps.length).toBeGreaterThan(28)
    expect(new Set(lps).size).toBe(lps.length)
    for (const venue of ["Uniswap v2", "Uniswap v3", "Uniswap v4", "Uniswap v4 Loop"]) expect(lps.some((line) => line.endsWith(`· ${venue} LP`))).toBe(true)
    expect(rest.filter((line) => /^stake (GHO|USDC)$/.test(line))).toHaveLength(1)
    const none = (await grantLines(grantOptions(world(), { umbrella: [] }))).shares(WALLET)
    expect(none.rest.some((line) => line.startsWith("stake "))).toBe(false)
  })

  it("plans every line of a wallet, and the lines of a record from before under their old names", async () => {
    const lines = await grantLines(grantOptions(world()))
    const { first, rest } = lines.shares(WALLET)
    for (const line of [...first, ...rest, "Loop LP", "Loop univ4-loop-USDC-DAI LP", "Uniswap v2 LP"]) {
      const plan = await lines.plan(line, LANE, WALLET)
      expect(plan.needs.length, line).toBeGreaterThan(0)
      expect(plan.needs.every((need) => need.amount > 0n)).toBe(true)
    }
    expect((await lines.plan("token USDC", LANE, WALLET)).detail).toBe("10 USDC (10000000 units) sent")
    await expect(lines.plan("token NOPE", LANE, WALLET)).rejects.toThrow("not listed")
  })

  it("counts the most one wallet takes of a token: its line, its LPs and its stake", async () => {
    const lines = await grantLines(grantOptions(world()))
    expect(await lines.perPerson("LINK")).toBe(1_510n * 10n ** 18n)
    expect(await lines.perPerson("UNI")).toBe((10n + 2n * 500n) * 10n ** 18n)
    expect(await lines.perPerson("NOPE")).toBe(0n)
  })

  it("mints the asked market's LP for Get LP: Full range for Full range, inside the band for a Custom one", async () => {
    const lines = await grantLines(grantOptions(world()))
    for (const market of manifest.markets.filter((m) => m.name === "uni-USDC-DAI-100")) {
      const plan = await lines.plan(marketLpLine(`${market.integrationId}-${market.marketId}`), LANE, WALLET)
      const { args } = decodeFunctionData({ abi: UNI_NPM, data: plan.rounds.flat().at(-1)!.data })
      const exact = args[0].tickLower === market.bandLower && args[0].tickUpper === market.bandUpper
      expect(exact).toBe(market.kind === "full-range")
      expect(args[0].tickLower).toBeGreaterThanOrEqual(market.bandLower)
      expect(args[0].tickUpper).toBeLessThanOrEqual(market.bandUpper)
      expect(args[0].recipient).toBe(WALLET)
    }
    await expect(lines.plan("Market 9-9 LP", LANE, WALLET)).rejects.toThrow()
  })

  it("refuses a chain other than the app's, a chain of real assets, and one with no deployment", async () => {
    for (const chainId of [CHAIN_ID + 1, ...REAL_ASSET_CHAIN_IDS]) {
      await expect(grantLines(grantOptions(world({ chainId }), chainId === 1 ? { chainId: 1 } : {}))).rejects.toBeInstanceOf(ChainRefused)
    }
    await expect(grantLines(grantOptions(world(), { manifest: async () => null }))).rejects.toThrow("no deployment")
    expect(SIGNER).not.toBe(LANE)
  })
})

describe("marketLpRef", () => {
  it("reads the market of a one-market LP line and nothing else", () => {
    expect(marketLpRef(marketLpLine("3-105"))).toBe("3-105")
    expect(marketLpRef("Loop LP")).toBeNull()
    expect(marketLpRef("Market 3-105 LP; x")).toBeNull()
  })
})
