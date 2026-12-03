import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { TopHoldersSection, type TopHolder } from "../top-holders"

vi.mock("@/app/components/display-preferences", () => ({
  useOptionalLocaleDisplayPreferences: () => ({ currency: "USD", language: "EN" }),
}))

afterEach(cleanup)

const NOW_MS = 1_800_000_000_000

const holders: TopHolder[] = Array.from({ length: 23 }, (_, index) => ({
  address: `0x${String(index + 1).padStart(40, "0")}`,
  amount: 1_000 - index * 10,
  valueUsd: 1_000 - index * 10,
  lastActivityAt: NOW_MS / 1000 - 3 * 86_400,
}))

describe("TopHoldersSection", () => {
  it("names the table per product, numbers its rows and pages ten at a time with the shared pager", () => {
    render(<TopHoldersSection variant="depositors" holders={holders} symbol="USDC" nowMs={NOW_MS} />)
    const section = screen.getByTestId("top-holders-depositors")
    expect(within(section).getByRole("heading", { name: "Top Depositors" })).toBeInTheDocument()
    expect(within(section).getByRole("columnheader", { name: "#" })).toBeInTheDocument()
    expect(within(section).getAllByRole("row")).toHaveLength(11)
    expect(within(section).queryByText(/See more/i)).toBeNull()
    const pager = within(section).getByRole("navigation", { name: "Top Depositors pagination" })
    fireEvent.click(within(pager).getByRole("button", { name: "Next page" }))
    expect(within(section).getByText("11")).toBeInTheDocument()
  })

  it("shows the latest activity as a localized relative time", () => {
    render(<TopHoldersSection variant="borrowers" holders={holders.slice(0, 1)} nowMs={NOW_MS} />)
    expect(screen.getByRole("heading", { name: "Top Borrowers" })).toBeInTheDocument()
    expect(screen.getByText("3d ago")).toBeInTheDocument()
  })
})
