import { describe, expect, it } from "vitest"
import { loopQuoteKey, loopQuoteRequest } from "@/app/lib/loop-system/quote-request"
import { swapQuoteKey } from "@/app/lib/swap-system/quote-types"

const market = { id: "chain-31337-market-3-8--gho" }
const position = { id: "loop:31337:3:0x01", leverage: 2 }
const base: Omit<Parameters<typeof loopQuoteRequest>[0], "leverage"> = {
  kind: "deleverage",
  market,
  position,
  hasUserInput: true,
  openingNew: false,
  slippageBps: null,
}

describe("loopQuoteRequest", () => {
  it("asks for nothing until the LP acts, or without a market or position", () => {
    expect(loopQuoteRequest({ ...base, leverage: "1.5", hasUserInput: false })).toBeNull()
    expect(loopQuoteRequest({ ...base, kind: "loop", leverage: "3", hasUserInput: false })).toBeNull()
    expect(loopQuoteRequest({ ...base, leverage: "" })).toBeNull()
    expect(loopQuoteRequest({ ...base, leverage: "1.5", position: null })).toBeNull()
  })

  it("turns a Loop target under the current leverage into a deleverage, and quotes Close without a target", () => {
    expect(loopQuoteRequest({ ...base, kind: "loop", leverage: "1.5" })).toMatchObject({
      actionType: "deleverage",
      targetLeverage: 1.5,
    })
    expect(loopQuoteRequest({ ...base, kind: "loop", leverage: "3" })).toMatchObject({ actionType: "loop" })
    expect(loopQuoteRequest({ ...base, kind: "close", leverage: "", hasUserInput: false })).toEqual({
      actionType: "close",
      marketSlug: market.id,
      positionId: position.id,
    })
  })
})

describe("quote keys", () => {
  it("differ whenever an input the quote answers differs", () => {
    const key = (input: Partial<typeof base> & { leverage: string }) =>
      loopQuoteKey(loopQuoteRequest({ ...base, ...input })!)
    expect(key({ leverage: "1.5" })).toBe(key({ leverage: "1.50" }))
    expect(key({ leverage: "1.5" })).not.toBe(key({ leverage: "1.88" }))
    expect(key({ leverage: "1.5" })).not.toBe(key({ leverage: "1.5", slippageBps: 30 }))
    expect(key({ leverage: "1.5" })).not.toBe(
      key({ leverage: "1.5", position: { ...position, id: "loop:31337:3:0x02" } }),
    )
    // A Sandbox loop being opened carries its amount in the position's id.
    expect(
      key({ kind: "loop", leverage: "3", openingNew: true, position: { id: "open:pool:2000", leverage: 1 } }),
    ).not.toBe(key({ kind: "loop", leverage: "3", openingNew: true, position: { id: "open:pool:200", leverage: 1 } }))
  })

  it("key a swap quote by its chain, pair, input amount and max slippage", () => {
    const request = { chainId: 1, inputAssetId: "eth", outputAssetId: "usdc", inputAmount: 2000, slippageBps: 50 }
    expect(swapQuoteKey(request)).toBe(swapQuoteKey({ ...request }))
    expect(swapQuoteKey(request)).not.toBe(swapQuoteKey({ ...request, inputAmount: 200 }))
    expect(swapQuoteKey(request)).not.toBe(swapQuoteKey({ ...request, outputAssetId: "usdt" }))
    expect(swapQuoteKey(request)).not.toBe(swapQuoteKey({ ...request, slippageBps: 100 }))
  })
})
