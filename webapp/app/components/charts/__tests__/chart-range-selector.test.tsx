import { cleanup, render } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { ChartRangeSelector } from "../chart-range-selector"
import { CHART_CONTROLS_ROW_CLASS } from "../types"
import { openPickerMenu, pickerMenuLabels, pickFromMenu } from "@/app/components/__tests__/picker-menu-test-utils"

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

afterEach(cleanup)

const classes = (element: Element | null) => element?.className.split(" ") ?? []

describe("ChartRangeSelector on phones (C19, Josue 7 Dec 2026)", () => {
  it("keeps only the pills when the chart has no metric tabs beside them", () => {
    const { container, getByRole } = render(<ChartRangeSelector activeRange="1M" onRangeChange={() => {}} />)
    expect(container.querySelector("[data-testid=chart-range-menu]")).toBeNull()
    expect(classes(getByRole("tablist"))).not.toContain("max-sm:hidden")
  })

  it("beside metric tabs, collapses the ranges into one pill that opens the app's dropdown (C47)", () => {
    const onRangeChange = vi.fn()
    const { container, getByRole } = render(
      <ChartRangeSelector activeRange="1M" onRangeChange={onRangeChange} ranges={["1W", "1M", "3M"]} compactOnPhone />,
    )
    // The pills are for sm up; the pill and its menu for phones only.
    expect(classes(getByRole("tablist"))).toContain("max-sm:hidden")
    const trigger = container.querySelector("[data-testid=chart-range-menu]")!
    expect(classes(trigger.parentElement)).toContain("sm:hidden")
    expect(trigger.textContent).toContain("1M")
    expect(trigger.getAttribute("aria-label")).toBe("Time range")
    openPickerMenu(trigger)
    expect(pickerMenuLabels()).toEqual(["1W", "1M", "3M"])
    cleanup()

    const again = render(
      <ChartRangeSelector activeRange="1M" onRangeChange={onRangeChange} ranges={["1W", "1M", "3M"]} compactOnPhone />,
    )
    pickFromMenu(again.container.querySelector("[data-testid=chart-range-menu]")!, "3M")
    expect(onRangeChange).toHaveBeenCalledWith("3M")
  })

  it("lays the ranges and the metric tabs on one row on a phone, never wrapped", () => {
    const row = CHART_CONTROLS_ROW_CLASS.split(" ")
    expect(row).toEqual(expect.arrayContaining(["flex", "justify-between", "sm:flex-wrap"]))
    expect(row).not.toContain("flex-wrap")
  })
})
