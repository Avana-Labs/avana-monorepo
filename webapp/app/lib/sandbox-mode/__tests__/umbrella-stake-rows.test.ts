import { describe, expect, it } from "vitest"
import { sandboxUmbrellaStakeRows } from "../umbrella-stake-rows"

describe("sandboxUmbrellaStakeRows", () => {
  it("lists one stake token row per staked Umbrella market, valued at its price", () => {
    const rows = sandboxUmbrellaStakeRows({
      markets: { gho: { symbol: "GHO", priceUsd: 1 }, usdc: { symbol: "USDC", priceUsd: 1 }, usdt: { symbol: "USDT", priceUsd: 1 } },
      positions: { gho: { amount: 5_000 }, usdc: { amount: 8_000 }, usdt: { amount: 0 } },
    })
    expect(rows.map((row) => [row.name, row.amount, row.valueUsd, row.swappable])).toEqual([
      ["Umbrella stkGHO", 5_000, 5_000, false],
      ["Umbrella stkUSDC", 8_000, 8_000, false],
    ])
  })

  it("is empty without a Sandbox Umbrella session", () => {
    expect(sandboxUmbrellaStakeRows(undefined)).toEqual([])
  })
})
