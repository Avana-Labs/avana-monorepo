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

describe("a discounted fee", () => {
  it("shows the fee charged, not the cent it rounds to, and the amount sent at its precision", () => {
    const flow = walletFlowUi({
      sends: [{ symbol: "GHO", amount: 100, usd: 100 }],
      fees: [{ symbol: "GHO", amount: 0.098, usd: 0.098 }],
    })
    expect(flow.platformFeeTokens).toBe("0.098 GHO")
    expect(flow.walletSends).toBe("100.098 GHO")
  })

  it("keeps a dollar fee to the cent when the cent states it", () => {
    const flow = walletFlowUi({ sends: [{ symbol: "USDC", amount: 851.4, usd: 851.4 }], fees: [{ symbol: "USDC", amount: 0.8514, usd: 0.8514 }] })
    expect(flow.platformFeeTokens).toBe("0.85 USDC")
    expect(flow.walletSends).toBe("852.25 USDC")
  })
})

// A stake at Max read "Stake 9,156.66 GHO", "Avana fee 8.97 GHO" and "You send 9,165.64 GHO": the exact total, rounded on its own.
describe("what is sent with its fee", () => {
  it("adds up to the amount and the fee as they read", () => {
    const flow = walletFlowUi({
      sends: [{ symbol: "GHO", amount: 9_156.664, usd: 9_156.664 }],
      fees: [{ symbol: "GHO", amount: 8.974, usd: 8.974 }],
    })
    expect(flow.platformFeeTokens).toBe("8.97 GHO")
    expect(flow.walletSends).toBe("9,165.63 GHO")
    expect(walletFlowUi({ sends: [usdc(0.5)], fees: [usdc(0.0005)] }).walletSends).toBe("0.5005 USDC")
  })
})
