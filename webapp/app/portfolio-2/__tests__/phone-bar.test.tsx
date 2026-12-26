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
    const withLp = bar("borrow", { pledgeable: ["p1"] })
    expect(labels(withLp)).toEqual(["Borrow", "Pledge"])
    expect(withLp.more[0]!.href).toBe("/borrow/pledge")
    expect(query(withLp.more[0]!.href).get("market")).toBe("p1")
  })

  it("Borrow: no Repay without debt; with one account every action opens on it and comes back to the tab", () => {
    const free = bar("borrow", { accounts: [{ marketId: "a" }] })
    expect(labels(free)).toEqual(["Borrow", "Pledge", "Remove", "Collect"])
    for (const action of [free.main, ...free.more]) {
      expect(query(action.href).get("market")).toBe("a")
      expect(query(action.href).get("return")).toBe("/portfolio?tab=borrow")
    }
    const owing = bar("borrow", { accounts: [{ marketId: "a", debt: { marketId: "a", debtId: "a:debt" } }] })
    expect(labels(owing)).toEqual(["Borrow", "Repay", "Pledge", "Remove", "Collect"])
    expect(owing.more[0]!.href).toBe("/borrow/repay")
    expect(query(owing.more[0]!.href).get("debt")).toBe("a:debt")
  })

  it("Borrow: with several accounts the action page picks, so no market is named", () => {
    const several = bar("borrow", {
      accounts: [{ marketId: "a", debt: { marketId: "a" } }, { marketId: "b", debt: { marketId: "b" } }],
      pledgeable: ["p1"],
    })
    for (const action of [several.main, ...several.more]) expect(query(action.href).get("market")).toBeNull()
    // One debt among several accounts: Repay still opens on it.
    const oneDebt = bar("borrow", { accounts: [{ marketId: "a", debt: { marketId: "a" } }, { marketId: "b" }] })
    expect(query(oneDebt.more[0]!.href).get("market")).toBe("a")
    expect(query(oneDebt.main.href).get("market")).toBeNull()
  })

  it("Loop: no Deleverage or Close without a loop; one loop opens them on it", () => {
    expect(labels(bar("loop", {}))).toEqual(["Loop"])
    const fresh = bar("loop", { loopable: ["m1"] })
    expect(labels(fresh)).toEqual(["Loop"])
    expect(fresh.main.href).toBe("/loop/open")
    expect(query(fresh.main.href).get("market")).toBe("m1")
    const one = bar("loop", { loops: [{ marketId: "m1", positionId: "l1" }], loopable: ["m2", "m3"] })
    expect(labels(one)).toEqual(["Loop", "Deleverage", "Close"])
    for (const action of [one.main, ...one.more]) {
      expect(query(action.href).get("position")).toBe("l1")
      expect(query(action.href).get("return")).toBe("/portfolio?tab=loop")
    }
    const two = bar("loop", { loops: [{ marketId: "m1", positionId: "l1" }, { marketId: "m2", positionId: "l2" }] })
    for (const action of [two.main, ...two.more]) expect(query(action.href).get("position")).toBeNull()
  })

  it("Earn: Deposit, and Withdraw only with a deposit", () => {
    expect(labels(bar("lend", { depositable: ["usdc", "gho"] }))).toEqual(["Deposit"])
    const one = bar("lend", { deposits: ["usdc"] })
    expect(labels(one)).toEqual(["Deposit", "Withdraw"])
    expect(one.more[0]!.href).toBe("/earn/usdc/withdraw")
    expect(query(one.more[0]!.href).get("market")).toBe("usdc")
    expect(query(bar("lend", { deposits: ["usdc", "gho"] }).more[0]!.href).get("market")).toBeNull()
  })

  it("Wallet: Swap, and Deposit only when a token can be deposited", () => {
    expect(labels(bar("wallet", {}))).toEqual(["Swap"])
    const model = bar("wallet", { depositable: ["usdc", "gho"] })
    expect(labels(model)).toEqual(["Swap", "Deposit"])
    expect(model.main.href).toBe("/actions/swap")
    expect(query(model.more[0]!.href).get("return")).toBe("/portfolio?tab=wallet")
  })
})
