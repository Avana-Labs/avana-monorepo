import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

import { DeadlineRow, SlippageRow } from "../site-chrome/settings-sections"
import { DEFAULT_APP_SETTINGS, getAppSettings, setAppSettings } from "@/app/lib/settings/app-settings"
import { setActiveLocale } from "@/app/lib/currency/active-rate"

beforeEach(() => {
  act(() => setAppSettings({ slippageBps: null, deadlineMinutes: DEFAULT_APP_SETTINGS.deadlineMinutes }))
})
afterEach(() => {
  cleanup()
  setActiveLocale("EN")
})

function typeAndLeave(input: HTMLElement, value: string) {
  fireEvent.focus(input)
  fireEvent.change(input, { target: { value } })
  fireEvent.blur(input)
}

describe("Max slippage", () => {
  it.each(["0,5", "0.5"])("%s saves one half of a percent, never 5%%", (typed) => {
    setActiveLocale("PT")
    render(<SlippageRow />)
    typeAndLeave(screen.getByRole("textbox"), typed)
    expect(getAppSettings().slippageBps).toBe(50)
    expect(screen.getByRole("textbox")).toHaveValue("0,5")
  })

  it("0,3 saves 0.3%", () => {
    setActiveLocale("DE")
    render(<SlippageRow />)
    typeAndLeave(screen.getByRole("textbox"), "0,3")
    expect(getAppSettings().slippageBps).toBe(30)
  })

  it("above the cap says the maximum, and leaving the field puts the saved value back", () => {
    render(<SlippageRow />)
    const input = screen.getByRole("textbox")
    fireEvent.change(input, { target: { value: "99" } })
    expect(screen.getByRole("alert")).toHaveTextContent("Maximum 5%")
    fireEvent.blur(input)
    expect(getAppSettings().slippageBps).toBeNull()
    expect(input).toHaveValue("")
    expect(screen.queryByRole("alert")).toBeNull()
  })
})

describe("Transaction deadline", () => {
  it("reads a comma as the decimal and rounds to whole minutes, never 25 for 2,5", () => {
    render(<DeadlineRow />)
    const input = screen.getByRole("textbox")
    typeAndLeave(input, "20,4")
    expect(getAppSettings().deadlineMinutes).toBe(20)
    expect(input).toHaveValue("20")
  })

  it("below the minimum says so and goes back to the saved value", () => {
    render(<DeadlineRow />)
    const input = screen.getByRole("textbox")
    fireEvent.change(input, { target: { value: "2,5" } })
    expect(screen.getByRole("alert")).toHaveTextContent("Minimum 5 minutes")
    fireEvent.blur(input)
    expect(getAppSettings().deadlineMinutes).toBe(DEFAULT_APP_SETTINGS.deadlineMinutes)
    expect(input).toHaveValue(String(DEFAULT_APP_SETTINGS.deadlineMinutes))
  })
})
