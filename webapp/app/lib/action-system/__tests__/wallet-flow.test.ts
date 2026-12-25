import { describe, expect, it } from "vitest"
import { walletFlowUi } from "@/app/lib/action-system/wallet-flow"

const usdc = (amount: number) => ({ symbol: "USDC", amount, usd: amount })

// The review says what the wallet's balances do, fees counted.
describe("walletFlowUi", () => {
  it("puts a deposit's fee on top of what is sent", () => {
    const ui = walletFlowUi({ sends: [usdc(1_000)], fees: [usdc(1)] })
    expect(ui.walletSends).toBe("1,001.00 USDC")
    expect(ui.walletReceives).toBeUndefined()
    expect(ui.platformFeeTokens).toBe("1.00 USDC")
    expect(ui.platformFeeLabel).toBe("1.00 USDC")
  })

  it("takes a borrow's or a withdrawal's fee out of what arrives", () => {
    expect(walletFlowUi({ receives: [usdc(1_000)], fees: [usdc(1)] }).walletReceives).toBe("999.00 USDC")
    expect(walletFlowUi({ receives: [usdc(200)], fees: [usdc(0.2)] }).walletReceives).toBe("199.80 USDC")
  })

  it("gives a closed loop its LP and what is left over; a fee paid from the wallet alone is no You send row", () => {
    const ui = walletFlowUi({ lpReceived: "WETH / USDC", receives: [usdc(12.1)], fees: [usdc(2.43)] })
    expect(ui.walletReceives).toBe("WETH / USDC LP + 9.67 USDC")
    const other = walletFlowUi({ lpReceived: "WETH / USDC", fees: [usdc(2.43)] })
    expect(other.walletSends).toBeUndefined()
    expect(other.platformFeeLabel).toBe("2.43 USDC")
  })
})
