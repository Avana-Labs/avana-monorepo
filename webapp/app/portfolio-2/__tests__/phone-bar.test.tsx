import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import type { DashboardLoopRow } from "@/app/dashboard/loop-collateral-table"
import { TransactAccessContext, type TransactAccess } from "@/app/lib/transact-access"
import type { BorrowSpokeGroup } from "../borrow-groups"
import { PortfolioPhoneBar, type PortfolioPhoneBarProps } from "../phone-bar"
import { portfolioPhoneBar, type PhoneBarInput, type PortfolioTabId } from "../phone-bar-model"

afterEach(() => cleanup())

/** The Manage sheet's code loads on the first tap: on a busy machine that first import takes over a second. */
const SHEET_WAIT = { timeout: 8000 }

const NOTHING: PhoneBarInput = { accounts: [], pledgeable: [], loops: [], loopable: [], deposits: [], depositable: [] }
const bar = (tab: PortfolioTabId, input: Partial<PhoneBarInput>) => portfolioPhoneBar(tab, { ...NOTHING, ...input })
const labels = (model: ReturnType<typeof bar>) => [model.main.label, ...model.more.map((action) => action.label)]
const query = (href: string) => new URLSearchParams(href.split("?")[1] ?? "")

// C23 (Josue, 7 and 21 Dec): one bar pinned at the bottom, the tab's main action and Manage. "Loop | Manage" and
// "Borrow | Manage" were repeated under every position.
describe("the Portfolio's phone bar, by tab", () => {
  it("Borrow: only Borrow with nothing pledged, and Pledge beside it once the wallet holds an LP", () => {
    expect(labels(bar("borrow", {}))).toEqual(["Borrow"])
    const withLp = bar("borrow", { pledgeable: ["p1"] })
    expect(labels(withLp)).toEqual(["Borrow", "Pledge"])
    expect(withLp.more[0]!.href).toContain("/actions/borrow/supply?market=p1")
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
    expect(owing.more[0]!.href).toContain("/actions/borrow/repay?market=a&debt=a%3Adebt")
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
    expect(fresh.main.href).toContain("/actions/loop/loop?market=m1")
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
    expect(one.more[0]!.href).toContain("/actions/lend/withdraw?market=usdc")
    expect(query(bar("lend", { deposits: ["usdc", "gho"] }).more[0]!.href).get("market")).toBeNull()
  })

  it("Wallet: Swap, and Deposit only when a token can be deposited", () => {
    expect(labels(bar("wallet", {}))).toEqual(["Swap"])
    const model = bar("wallet", { depositable: ["usdc", "gho"] })
    expect(labels(model)).toEqual(["Swap", "Deposit"])
    expect(model.main.href).toBe("/swap")
    expect(query(model.more[0]!.href).get("return")).toBe("/portfolio?tab=wallet")
  })
})

const group = (accounts: { id: string; debtUsd: number }[]) =>
  ({
    spokeId: "s1",
    accounts: accounts.map(({ id, debtUsd }) => ({
      accountId: id,
      debts: debtUsd > 0 ? [{ id: `${id}:debt`, pool: { id }, borrowedUsd: debtUsd }] : [],
    })),
  }) as unknown as BorrowSpokeGroup

const loopRow = (id: string) => ({ position: { id }, market: { id: `m-${id}` } }) as unknown as DashboardLoopRow

function renderBar(props: Partial<PortfolioPhoneBarProps> & { tab: PortfolioTabId }, access: TransactAccess = "ready") {
  return render(
    <TransactAccessContext.Provider value={access}>
      <PortfolioPhoneBar borrowGroups={[]} pledgeable={[]} loops={[]} loopable={[]} deposits={[]} depositable={[]} {...props} />
    </TransactAccessContext.Provider>,
  )
}

describe("PortfolioPhoneBar", () => {
  it("is the detail pages' pinned bar, once, hidden from md, with at most two buttons on every tab", () => {
    const full = {
      borrowGroups: [group([{ id: "a", debtUsd: 500 }, { id: "b", debtUsd: 0 }])],
      pledgeable: ["p1"],
      loops: [loopRow("l1"), loopRow("l2")],
      loopable: ["m9"],
      deposits: ["usdc"],
      depositable: ["usdc", "gho"],
    }
    for (const tab of ["wallet", "lend", "borrow", "loop"] as const) {
      const view = renderBar({ tab, ...full })
      const bars = view.container.querySelectorAll('[data-frame="mobile-bar"]')
      expect(bars).toHaveLength(1)
      expect(bars[0]!.className).toContain("fixed")
      expect(bars[0]!.className).toContain("safe-area-inset-bottom")
      expect(screen.getByTestId("portfolio2-phone-bar").className).toContain("md:hidden")
      const controls = [...within(bars[0] as HTMLElement).queryAllByRole("link"), ...within(bars[0] as HTMLElement).queryAllByRole("button")]
      expect(controls.length).toBeGreaterThan(0)
      expect(controls.length).toBeLessThanOrEqual(2)
      view.unmount()
    }
  })

  it("Borrow: Borrow and Manage, whose sheet lists what the accounts allow", async () => {
    renderBar({ tab: "borrow", borrowGroups: [group([{ id: "a", debtUsd: 500 }])] })
    const borrow = screen.getByRole("link", { name: "Borrow" })
    expect(borrow.getAttribute("href")).toContain("/actions/borrow/borrow?market=a")
    fireEvent.click(screen.getByRole("button", { name: "Manage" }))
    const sheet = await screen.findByTestId("manage-sheet-actions", {}, SHEET_WAIT)
    expect(within(sheet).getAllByRole("link").map((link) => link.textContent)).toEqual(["Repay", "Pledge", "Remove", "Collect"])
  })

  it("Loop: Loop alone with no loop, then Manage with Deleverage and Close", async () => {
    const empty = renderBar({ tab: "loop", loopable: ["m1", "m2"] })
    expect(screen.getAllByRole("link").map((link) => link.textContent)).toEqual(["Loop"])
    expect(screen.queryByRole("button")).toBeNull()
    empty.unmount()
    renderBar({ tab: "loop", loops: [loopRow("l1")] })
    fireEvent.click(screen.getByRole("button", { name: "Manage" }))
    const sheet = await screen.findByTestId("manage-sheet-actions", {}, SHEET_WAIT)
    expect(within(sheet).getAllByRole("link").map((link) => link.textContent)).toEqual(["Deleverage", "Close"])
  })

  it("Earn and Wallet: two links, no Manage", () => {
    const earn = renderBar({ tab: "lend", deposits: ["usdc"], depositable: ["gho"] })
    expect(screen.getAllByRole("link").map((link) => link.textContent)).toEqual(["Deposit", "Withdraw"])
    earn.unmount()
    renderBar({ tab: "wallet", depositable: ["gho"] })
    expect(screen.getAllByRole("link").map((link) => link.textContent)).toEqual(["Swap", "Deposit"])
    expect(screen.queryByRole("button")).toBeNull()
  })

  it("a guest gets the one access button, as on the detail pages", () => {
    renderBar({ tab: "borrow", borrowGroups: [group([{ id: "a", debtUsd: 500 }])] }, "guest")
    expect(screen.getAllByRole("link").map((link) => link.textContent)).toEqual(["Enter the testnet"])
  })
})
