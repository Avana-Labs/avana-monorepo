import { cleanup, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { ListPhoneBar, listPhoneBar } from "../list-phone-bar"

afterEach(cleanup)

const labels = (model: ReturnType<typeof listPhoneBar>) => [model.main.label, ...model.more.map((action) => action.label)]

// One bar pinned at the bottom of the list page: the product's first step, then Manage with the rest, as Umbrella's.
describe("the Borrow and Loop list pages' phone bar", () => {
  it("Borrow: Pledge, with Borrow, Repay, Remove and Collect in Manage", () => {
    const bar = listPhoneBar("borrow")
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

  it("Loop: Loop, with Deleverage and Close in Manage", () => {
    const bar = listPhoneBar("loop")
    expect(labels(bar)).toEqual(["Leverage", "Deleverage", "Close"])
    expect([bar.main, ...bar.more].map((action) => action.href)).toEqual(["/leverage/open", "/leverage/deleverage", "/leverage/close"])
  })

  it.each(["borrow", "loop"] as const)("%s: two buttons in the pinned bar, phones only", (page) => {
    render(<ListPhoneBar page={page} />)
    const wrapper = screen.getByTestId(`${page}-phone-bar`)
    expect(wrapper).toHaveClass("md:hidden")
    const bar = wrapper.querySelector("[data-frame='mobile-bar']") as HTMLElement
    expect(bar).not.toBeNull()
    const main = within(bar).getByRole("link")
    expect(main.textContent).toBe(listPhoneBar(page).main.label)
    expect(main.getAttribute("href")).toBe(listPhoneBar(page).main.href)
    expect(within(bar).getByRole("button", { name: "Manage" })).toBeTruthy()
  })
})
