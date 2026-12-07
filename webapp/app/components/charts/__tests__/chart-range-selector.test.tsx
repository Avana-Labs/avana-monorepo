import { cleanup, fireEvent, render } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { ChartRangeSelector } from "../chart-range-selector"
import { CHART_CONTROLS_ROW_CLASS } from "../types"

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

afterEach(cleanup)

const classes = (element: Element | null) => element?.className.split(" ") ?? []

describe("ChartRangeSelector on phones (C19, Josue 7 Dec 2026)", () => {
  it("keeps only the pills when the chart has no metric tabs beside them", () => {
    const { container, getByRole } = render(<ChartRangeSelector activeRange="1M" onRangeChange={() => {}} />)
    expect(container.querySelector("select")).toBeNull()
    expect(classes(getByRole("tablist"))).not.toContain("max-sm:hidden")
  })

  it("beside metric tabs, collapses the ranges into one pill that opens the phone's picker", () => {
    const onRangeChange = vi.fn()
    const { container, getByRole } = render(
      <ChartRangeSelector activeRange="1M" onRangeChange={onRangeChange} ranges={["1W", "1M", "3M"]} compactOnPhone />,
    )
    // The pills are for sm up; the pill and its select for phones only.
    expect(classes(getByRole("tablist"))).toContain("max-sm:hidden")
    const select = container.querySelector("select")!
    expect(classes(select.closest("label"))).toContain("sm:hidden")
    expect(select.closest("label")!.textContent).toContain("1M")
    expect(Array.from(select.options).map((option) => option.value)).toEqual(["1W", "1M", "3M"])
    // 16px, so iOS opens the picker without zooming the page.
    expect(classes(select)).toContain("text-[16px]")

    fireEvent.change(select, { target: { value: "3M" } })
    expect(onRangeChange).toHaveBeenCalledWith("3M")
  })

  it("lays the ranges and the metric tabs on one row on a phone, never wrapped", () => {
    const row = CHART_CONTROLS_ROW_CLASS.split(" ")
    expect(row).toEqual(expect.arrayContaining(["flex", "justify-between", "sm:flex-wrap"]))
    expect(row).not.toContain("flex-wrap")
  })
})
