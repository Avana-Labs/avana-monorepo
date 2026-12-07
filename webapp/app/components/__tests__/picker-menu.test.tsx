import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { forgetPickerMenuForTests, PickerMenu, preloadPickerMenu } from "@/app/components/picker-menu"
import { pickFromMenu, pickerMenuLabels } from "./picker-menu-test-utils"

const OPTIONS = [
  { id: "apy", label: "APY" },
  { id: "tvl", label: "TVL" },
] as const

function renderMenu(onChange = vi.fn()) {
  render(<PickerMenu options={OPTIONS} value="apy" onChange={onChange} label="Figure shown" trigger={<span>APY</span>} />)
  return onChange
}

// 7 Dec 2026: the Radix dropdown stays out of every table page's first load; the trigger loads it on first use.
describe("PickerMenu", () => {
  afterEach(async () => {
    cleanup()
    await preloadPickerMenu()
  })

  it("is a plain trigger until used, then a tap opens the app's menu", async () => {
    forgetPickerMenuForTests()
    renderMenu()
    const trigger = screen.getByRole("button", { name: "Figure shown" })
    expect(trigger).toHaveAttribute("aria-haspopup", "menu")
    expect(screen.queryAllByRole("menuitem")).toHaveLength(0)

    fireEvent.click(trigger)
    expect(await screen.findAllByRole("menuitem")).toHaveLength(2)
    expect(pickerMenuLabels()).toEqual(["APY", "TVL"])
  })

  it("once loaded, opens straight away and reports the pick", () => {
    const onChange = renderMenu()
    pickFromMenu(screen.getByRole("button", { name: "Figure shown" }), "TVL")
    expect(onChange).toHaveBeenCalledWith("tvl")
  })
})
