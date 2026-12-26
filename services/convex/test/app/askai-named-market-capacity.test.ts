import { describe, expect, it } from "vitest"
import { ungroundedNumbers } from "../../convex/lib/askAI/grounding"
import { sandboxBorrowCapacity, type SandboxSnapshot } from "../../convex/lib/askAI/sandboxSnapshot"

const ETH_USD = 1_578.52
/** A weETH / WETH account with no debt at its Max LTV of 81%, a loan elsewhere and a loop holding most of the debt. */
const snapshot: SandboxSnapshot = {
  asOf: 1_797_500_000_000,
  netValueUsd: 1_058_652.71,
  walletUsd: 145_653.71,
  suppliedUsd: 300_000,
  borrowedUsd: 126_000,
  availableToBorrowUsd: 9_513.86,
  lowestHealthFactor: 1.8,
  wallet: [],
  lend: [],
  prices: [{ symbol: "WETH", priceUsd: ETH_USD }],
  borrow: [
    {
      venue: "Curve Correlated",
      marketId: "curve-correlated-weeth-weth",
      pair: "weETH / WETH",
      collateralUsd: 10_510.94,
      debtUsd: 0,
      availableUsd: 8_513.86,
      lends: ["WETH"],
      debts: [],
    },
    {
      venue: "Uniswap v3",
      marketId: "uni-v3-stable-usdc-usdt",
      pair: "USDC / USDT",
      collateralUsd: 3_000,
      debtUsd: 1_000,
      availableUsd: 1_000,
      healthFactor: 2.6,
      debts: [{ symbol: "USDC", usd: 1_000 }],
    },
  ],
  loops: [{ pair: "Stable Loop · USDC / USDT", collateralUsd: 250_000, debtUsd: 125_000, debtSymbol: "USDT", leverage: 2, healthFactor: 1.8 }],
}

describe("Ask AI borrow capacity for a market the question names", () => {
  it("gives the named account's own figures, not the whole account's", () => {
    const read = sandboxBorrowCapacity(snapshot, "How much can I still borrow on my weETH/WETH?")
    expect(read.capacity).toMatchObject({
      pair: "weETH / WETH",
      availableBorrowCapacityUsd: 8_513.86,
      totalBorrowedUsd: 0,
      collateralValueUsd: 10_510.94,
      availableBorrowCapacity: "5.39 WETH",
    })
    expect("accountCapacity" in read && read.accountCapacity.totalBorrowedUsd).toBe(126_000)
  })

  it("keeps the whole account when the question names no market, or more than one", () => {
    expect(sandboxBorrowCapacity(snapshot, "How much can I borrow?").capacity.totalBorrowedUsd).toBe(126_000)
    expect(sandboxBorrowCapacity(snapshot, "weETH/WETH or USDC/USDT?").capacity.totalBorrowedUsd).toBe(126_000)
  })
})

describe("Ask AI's figure check on token amounts", () => {
  const read = { account: { availableUsd: 8_513.86 }, prices: [{ symbol: "ETH", priceUsd: ETH_USD }] }

  it("accepts a dollar figure it read written in a token at the price it read", () => {
    expect(ungroundedNumbers("You can borrow about 5.39 WETH more.", read)).toEqual([])
    expect(ungroundedNumbers("That is roughly 5.4 ETH.", read)).toEqual([])
  })

  it("still flags a token amount that no read figure gives", () => {
    expect(ungroundedNumbers("You can borrow about 5.75 ETH more.", read)).toEqual(["5.75"])
  })
})
