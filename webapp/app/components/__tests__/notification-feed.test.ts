import { describe, expect, it } from "vitest"
import { displayNotificationBody, translateNotificationText } from "../site-chrome/notification-feed"

const marked = (key: string) => `«${key}»`

describe("notification bodies under Settings", () => {
  const euro = (usd: number) => `€${(usd * 0.9).toFixed(2)}`
  it("shows dollar figures in the chosen currency", () => {
    expect(displayNotificationBody("WBTC · $54,543.62", { exact: euro, hide: false })).toBe("WBTC · €49089.26")
    expect(displayNotificationBody("1 ETH → 1,485.01 USDC", { exact: euro, hide: false })).toBe("1 ETH → 1,485.01 USDC")
  })

  it("hides balances and token amounts, never health factors, rates or words", () => {
    const hidden = (body: string) => displayNotificationBody(body, { exact: euro, hide: true })
    expect(hidden("WBTC · $54,543.62")).toBe("WBTC · ••••")
    expect(hidden("1 ETH → 1,485.01 USDC")).toBe("•••• ETH → •••• USDC")
    expect(hidden("0.5 wstETH → 0.6 ETH")).toBe("•••• wstETH → •••• ETH")
    expect(hidden("WETH/USDC · 1.31")).toBe("WETH/USDC · 1.31")
    expect(hidden("AAVE / GHO · 1.5× → 2.5×")).toBe("AAVE / GHO · 1.5× → 2.5×")
    expect(hidden("A borrow position's health factor is 1.02. At 1.00 it can be liquidated.")).toBe(
      "A borrow position's health factor is 1.02. At 1.00 it can be liquidated.",
    )
    expect(hidden("USDC supply rate rose from 3.20% to 4.10%.")).toBe("USDC supply rate rose from 3.20% to 4.10%.")
  })
})

describe("notification text", () => {

  it("translates sentences with figures around the figures", () => {
    expect(translateNotificationText("USDC supply rate rose from 3.20% to 4.10%.", (key) => key)).toBe("USDC deposit rate is up to 4.10% (was 3.20%).")
    expect(translateNotificationText("USDC supply rate rose", marked)).toBe("«USDC deposit rate rose»")
    expect(translateNotificationText("A borrow position's health factor is 1.02. At 1.00 it can be liquidated. Repay or add collateral now.", marked)).toBe(
      "«A borrow position's health factor is 1.02. At 1.00 it can be liquidated. Repay or add collateral now.»",
    )
  })
})
