import { act, cleanup, render, screen, within } from "@testing-library/react"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import type { ReactNode } from "react"
import { ListPhoneBar, listPhoneBar, NOTHING_HELD, type ListPhoneBarHoldings } from "../list-phone-bar"
import { AvanaSessionsContext, LoopSessionContext } from "@/app/lib/avana-session/avana-sessions-context"
import type { AvanaSessions, LoopSession } from "@/app/lib/avana-session/avana-sessions-provider"

const borrowAccounts = vi.hoisted(() => ({
  supplies: [] as { pool: { collateralUsd: number }; priceUnavailable?: boolean }[],
  debts: [] as { borrowedUsd: number }[],
  walletLp: 0,
  fees: 0,
}))
vi.mock("@/app/lib/borrow-system/use-wallet-borrow-accounts", () => ({
  useWalletBorrowAccounts: () => ({
    supplies: borrowAccounts.supplies,
    debts: borrowAccounts.debts,
    session: {},
    walletId: "0x00000000000000000000000000000000000000aa",
    loaded: true,
  }),
}))
vi.mock("@/app/portfolio-2/unpledged-pools", () => ({
  useUnpledgedPools: () => ({ pools: Array.from({ length: borrowAccounts.walletLp }, (_, i) => ({ marketId: `lp-${i}` })), borrowUsd: 0 }),
}))
vi.mock("@/app/lib/action-system/resolve-borrow-context", () => ({
  claimSelectItemsForWallet: () => Array.from({ length: borrowAccounts.fees }, (_, i) => ({ id: `fees-${i}`, claimableUsd: 1 })),
}))
vi.mock("@/app/dashboard/dashboard-loop-tab", () => ({
  buildDashboardLoopRows: (positions: readonly unknown[]) => positions.map((position) => ({ position })),
}))

// The held bar is its own chunk: loaded once up front, so the first render in session shows it, not the signed-out bar, on a slow runner too.
beforeAll(async () => {
  await import("../list-phone-bar-holdings")
})

afterEach(() => {
  cleanup()
  borrowAccounts.supplies = []
  borrowAccounts.debts = []
  borrowAccounts.walletLp = 0
  borrowAccounts.fees = 0
})

const labels = (model: ReturnType<typeof listPhoneBar>) => [model.main.label, ...model.more.map((action) => action.label)]
const ALL_HELD: ListPhoneBarHoldings = { pledged: true, walletLp: true, debt: true, fees: true, leverage: true }

function inSession(children: ReactNode, positions: readonly unknown[] = []) {
  return (
    <AvanaSessionsContext.Provider value={{} as AvanaSessions}>
      <LoopSessionContext.Provider value={{ positions, markets: [] } as unknown as LoopSession}>{children}</LoopSessionContext.Provider>
    </AvanaSessionsContext.Provider>
  )
}

async function drawn(page: "borrow" | "loop", ui: ReactNode) {
  render(ui)
  await act(async () => {})
  return screen.getByTestId(`${page}-phone-bar`).querySelector("[data-frame='mobile-bar']") as HTMLElement
}

// One bar pinned at the bottom of the list page: the product's first step, then Manage with only what the wallet can do, as Portfolio's.
describe("the Borrow and Leverage list pages' phone bar", () => {
  it("Borrow: Pledge, with Borrow, Repay, Remove and Collect in Manage when the wallet holds all of them", () => {
    const bar = listPhoneBar("borrow", ALL_HELD)
    expect(labels(bar)).toEqual(["Pledge", "Borrow", "Repay", "Remove", "Collect"])
    // No market named: each action page opens on its picker and closes back to /borrow.
    expect([bar.main, ...bar.more].map((action) => action.href)).toEqual([
      "/borrow/pledge",
      "/borrow/borrow",
      "/borrow/repay",
      "/borrow/remove",
      "/borrow/collect",
    ])
  })

  it("Borrow: each action only with what it needs", () => {
    expect(labels(listPhoneBar("borrow", NOTHING_HELD))).toEqual(["Pledge"])
    // Collateral pledged, no debt: nothing to repay.
    expect(labels(listPhoneBar("borrow", { ...NOTHING_HELD, pledged: true }))).toEqual(["Pledge", "Borrow", "Remove", "Collect"])
    // LP in the wallet only: a borrow pledges it in the same step; nothing pledged to remove or collect on.
    expect(labels(listPhoneBar("borrow", { ...NOTHING_HELD, walletLp: true }))).toEqual(["Pledge", "Borrow"])
    expect(labels(listPhoneBar("borrow", { ...NOTHING_HELD, debt: true }))).toEqual(["Pledge", "Repay"])
    expect(labels(listPhoneBar("borrow", { ...NOTHING_HELD, fees: true }))).toEqual(["Pledge", "Collect"])
  })

  it("Leverage: Deleverage and Close only with an open position", () => {
    const bar = listPhoneBar("loop", { ...NOTHING_HELD, leverage: true })
    expect(labels(bar)).toEqual(["Leverage", "Deleverage", "Close"])
    expect([bar.main, ...bar.more].map((action) => action.href)).toEqual(["/leverage/open", "/leverage/deleverage", "/leverage/close"])
    expect(labels(listPhoneBar("loop", NOTHING_HELD))).toEqual(["Leverage"])
    // Borrow holdings never open the Leverage page's Manage.
    expect(labels(listPhoneBar("loop", { ...ALL_HELD, leverage: false }))).toEqual(["Leverage"])
  })

  it.each(["borrow", "loop"] as const)("%s: signed out, only the main button, phones and tablets", async (page) => {
    const bar = await drawn(page, <ListPhoneBar page={page} />)
    expect(screen.getByTestId(`${page}-phone-bar`)).toHaveClass("lg:hidden")
    const main = within(bar).getByRole("link")
    expect(main.textContent).toBe(listPhoneBar(page).main.label)
    expect(main.getAttribute("href")).toBe(listPhoneBar(page).main.href)
    expect(within(bar).queryByRole("button", { name: "Manage" })).toBeNull()
    expect(bar).toHaveClass("grid-cols-1")
  })

  it("Borrow: an empty wallet keeps Manage hidden", async () => {
    const bar = await drawn("borrow", inSession(<ListPhoneBar page="borrow" />))
    expect(within(bar).getAllByRole("link")).toHaveLength(1)
    expect(within(bar).queryByRole("button", { name: "Manage" })).toBeNull()
  })

  it("Borrow: pledged collateral and a debt open Manage", async () => {
    borrowAccounts.supplies = [{ pool: { collateralUsd: 1200 } }]
    borrowAccounts.debts = [{ borrowedUsd: 300 }]
    const bar = await drawn("borrow", inSession(<ListPhoneBar page="borrow" />))
    expect(within(bar).getByRole("link").textContent).toBe("Pledge")
    expect(within(bar).getByRole("button", { name: "Manage" })).toBeTruthy()
    expect(bar).toHaveClass("grid-cols-2")
  })

  it("Borrow: only fees to collect shows Collect as the second button, no Manage", async () => {
    borrowAccounts.fees = 1
    const bar = await drawn("borrow", inSession(<ListPhoneBar page="borrow" />))
    const links = within(bar).getAllByRole("link")
    expect(links.map((link) => link.textContent)).toEqual(["Pledge", "Collect"])
    expect(links[1]!.getAttribute("href")).toBe("/borrow/collect")
    expect(within(bar).queryByRole("button", { name: "Manage" })).toBeNull()
  })

  it("Leverage: an open position opens Manage; none keeps it hidden", async () => {
    const empty = await drawn("loop", inSession(<ListPhoneBar page="loop" />))
    expect(within(empty).queryByRole("button", { name: "Manage" })).toBeNull()
    cleanup()
    const open = await drawn("loop", inSession(<ListPhoneBar page="loop" />, [{ id: "position-1" }]))
    expect(within(open).getByRole("link").textContent).toBe("Leverage")
    expect(within(open).getByRole("button", { name: "Manage" })).toBeTruthy()
  })
})
