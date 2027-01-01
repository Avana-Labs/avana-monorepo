import { cleanup, } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { portfolioPhoneBar, type PhoneBarInput, type PortfolioTabId } from "../phone-bar-model"
import { actionLinkState, resetActionLinksForTests } from "@/app/lib/action-system/action-links"

afterEach(() => {
  cleanup()
  resetActionLinksForTests()
})

const NOTHING: PhoneBarInput = { accounts: [], pledgeable: [], loops: [], loopable: [], deposits: [], depositable: [] }
const bar = (tab: PortfolioTabId, input: Partial<PhoneBarInput>) => portfolioPhoneBar(tab, { ...NOTHING, ...input })
const labels = (model: ReturnType<typeof bar>) => [model.main.label, ...model.more.map((action) => action.label)]
/** What an action link opens with: its address's query and the ids the link keeps out of it. */
// Real book ids, so each link is the readable address the app writes for it.
const POOL = "sepolia-market-3-37"
const ACCOUNT_A = "sepolia-market-3-118"
const ACCOUNT_B = "sepolia-market-4-15"
const LOOP_A = "sepolia-market-3-39--gho"
const LOOP_B = "sepolia-market-3-41--gho"
const query = (href: string) => {
  const params = new URLSearchParams(href.split("?")[1] ?? "")
  for (const [key, value] of Object.entries(actionLinkState(href) ?? {})) if (value) params.set(key, value)
  return params
}

// One bar pinned at the bottom, the tab's main action and Manage. "Loop | Manage" and
// "Borrow | Manage" were repeated under every position.
describe("the Portfolio's phone bar, by tab", () => {
  it("Borrow: only Borrow with nothing pledged, and Pledge beside it once the wallet holds an LP", () => {
    expect(labels(bar("borrow", {}))).toEqual(["Borrow"])
    const withLp = bar("borrow", { pledgeable: [POOL] })
    expect(labels(withLp)).toEqual(["Borrow", "Pledge"])
    expect(withLp.more[0]!.href).toBe("/borrow/sepolia/collateral/uniswap-v4-dynamic-stable/gho-usdc?action=pledge")
    expect(query(withLp.more[0]!.href).get("market")).toBe(POOL)
  })

  it("Borrow: no Repay without debt; with one account every action opens on it and comes back to the tab", () => {
    const free = bar("borrow", { accounts: [{ marketId: ACCOUNT_A }] })
    expect(labels(free)).toEqual(["Borrow", "Pledge more", "Remove", "Collect fees"])
    for (const action of [free.main, ...free.more]) {
      expect(query(action.href).get("market")).toBe(ACCOUNT_A)
      expect(query(action.href).get("return")).toBe("/portfolio?tab=borrow")
    }
    const owing = bar("borrow", { accounts: [{ marketId: ACCOUNT_A, debt: { marketId: ACCOUNT_A, debtId: "a:debt" } }] })
    expect(labels(owing)).toEqual(["Borrow", "Repay", "Pledge more", "Remove", "Collect fees"])
    // 3-118 is the third band of its pool.
    expect(owing.more[0]!.href).toBe("/borrow/sepolia/collateral/uniswap-v4-stable/gho-usdc-0.01?action=repay&range=custom-0.99-1.01")
    expect(query(owing.more[0]!.href).get("debt")).toBe("a:debt")
  })

  it("Borrow: with several accounts the action page picks, so no market is named", () => {
    const several = bar("borrow", {
      accounts: [{ marketId: ACCOUNT_A, debt: { marketId: ACCOUNT_A } }, { marketId: ACCOUNT_B, debt: { marketId: ACCOUNT_B } }],
      pledgeable: [POOL],
    })
    for (const action of [several.main, ...several.more]) expect(query(action.href).get("market")).toBeNull()
    // One debt among several accounts: Repay still opens on it.
    const oneDebt = bar("borrow", { accounts: [{ marketId: ACCOUNT_A, debt: { marketId: ACCOUNT_A } }, { marketId: ACCOUNT_B }] })
    expect(query(oneDebt.more[0]!.href).get("market")).toBe(ACCOUNT_A)
    expect(query(oneDebt.main.href).get("market")).toBeNull()
  })

  it("Loop: no Deleverage or Close without a loop; one loop opens them on it", () => {
    expect(labels(bar("loop", {}))).toEqual(["Leverage"])
    const fresh = bar("loop", { loopable: [LOOP_A] })
    expect(labels(fresh)).toEqual(["Leverage"])
    expect(fresh.main.href).toBe("/leverage/sepolia/uniswap-v4-loop-blue-chip/usdc-weth?borrow=gho&action=open")
    expect(query(fresh.main.href).get("market")).toBe(LOOP_A)
    const one = bar("loop", { loops: [{ marketId: LOOP_A, positionId: "l1" }], loopable: [LOOP_B, "sepolia-market-3-103--usdc"] })
    expect(labels(one)).toEqual(["Leverage", "Deleverage", "Close"])
    for (const action of [one.main, ...one.more]) {
      expect(query(action.href).get("position")).toBe("l1")
      expect(query(action.href).get("return")).toBe("/portfolio?tab=loop")
    }
    const two = bar("loop", { loops: [{ marketId: LOOP_A, positionId: "l1" }, { marketId: LOOP_B, positionId: "l2" }] })
    for (const action of [two.main, ...two.more]) expect(query(action.href).get("position")).toBeNull()
  })

  it("Earn: Deposit, and Withdraw only with a deposit", () => {
    expect(labels(bar("lend", { depositable: ["usdc", "gho"] }))).toEqual(["Deposit"])
    const one = bar("lend", { deposits: ["usdc"] })
    expect(labels(one)).toEqual(["Deposit", "Withdraw"])
    expect(one.more[0]!.href).toBe("/earn/sandbox/usdc?action=withdraw")
    expect(query(one.more[0]!.href).get("market")).toBe("usdc")
    expect(query(bar("lend", { deposits: ["usdc", "gho"] }).more[0]!.href).get("market")).toBeNull()
  })

  it("Wallet: Borrow, and Deposit only when a token can be deposited", () => {
    expect(labels(bar("wallet", {}))).toEqual(["Borrow"])
    const model = bar("wallet", { depositable: ["usdc", "gho"] })
    expect(labels(model)).toEqual(["Borrow", "Deposit"])
    expect(query(model.main.href).get("return")).toBe("/portfolio?tab=wallet")
    expect(query(model.more[0]!.href).get("return")).toBe("/portfolio?tab=wallet")
  })
})
