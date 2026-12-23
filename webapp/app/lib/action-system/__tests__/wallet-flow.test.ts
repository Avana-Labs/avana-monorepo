import { describe, expect, it } from "vitest"
import { feeUsdLabel, tokenFigure, walletFlowUi } from "@/app/lib/action-system/wallet-flow"

const usdc = (amount: number) => ({ symbol: "USDC", amount, usd: amount })
const gho = (amount: number) => ({ symbol: "GHO", amount, usd: amount })

// S7-115, S7-33: the review says what the wallet's balances do, fees counted.
describe("walletFlowUi", () => {
  it("puts a deposit's fee on top of what is sent", () => {
    const ui = walletFlowUi({ sends: [usdc(1_000)], fees: [usdc(1)] })
    expect(ui.walletSends).toBe("1,001.00 USDC")
    expect(ui.walletReceives).toBeUndefined()
    expect(ui.platformFeeTokens).toBe("1.00 USDC")
    expect(ui.platformFeeLabel).toBe("1.00 USDC ($1.00)")
  })

  it("takes a borrow's or a withdrawal's fee out of what arrives", () => {
    expect(walletFlowUi({ receives: [usdc(1_000)], fees: [usdc(1)] }).walletReceives).toBe("999.00 USDC")
    expect(walletFlowUi({ receives: [usdc(200)], fees: [usdc(0.2)] }).walletReceives).toBe("199.80 USDC")
  })

  it("nets both fees of a borrow that pledges first, and names the LP that leaves", () => {
    const ui = walletFlowUi({ lpSent: "WETH / USDC", receives: [gho(1_000)], fees: [gho(2), gho(1)] })
    expect(ui.walletSends).toBe("WETH / USDC LP")
    expect(ui.walletReceives).toBe("997.00 GHO")
    expect(ui.platformFeeTokens).toBe("3.00 GHO")
  })

  it("gives a closed loop its LP and what is left over; a fee paid from the wallet alone is no You send row", () => {
    const ui = walletFlowUi({ lpReceived: "WETH / USDC", receives: [usdc(12.1)], fees: [usdc(2.43)] })
    expect(ui.walletReceives).toBe("WETH / USDC LP + 9.67 USDC")
    const other = walletFlowUi({ lpReceived: "WETH / USDC", fees: [usdc(2.43)] })
    expect(other.walletSends).toBeUndefined()
    expect(other.platformFeeLabel).toBe("2.43 USDC ($2.43)")
  })

  it("states a fee known only in dollars, and never as none", () => {
    expect(walletFlowUi({ lpSent: "A / B LP", feesUsd: 9.37 })).toMatchObject({ walletSends: "A / B LP", platformFeeLabel: "$9.37" })
    expect(feeUsdLabel(0.004)).toBe("<$0.01")
    expect(feeUsdLabel(0)).toBe("$0.00")
  })

  it("writes one figure per size: two decimals, six under a hundredth (22 Dec review)", () => {
    expect(tokenFigure(0.999999, "USDC")).toBe("1.00 USDC")
    expect(tokenFigure(54.6037, "USDT")).toBe("54.60 USDT")
    expect(tokenFigure(0.000712, "ETH")).toBe("0.000712 ETH")
  })
})
