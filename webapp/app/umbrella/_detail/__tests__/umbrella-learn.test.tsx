import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { UmbrellaLearn } from "../UmbrellaLearn"

afterEach(cleanup)

// Josue (2 Dec 2026): "Learn Umbrella" is back on /umbrella, as Portfolio's "Learn Avana" grid.
describe("UmbrellaLearn", () => {
  it("explains Umbrella in six cards under its heading", () => {
    render(<UmbrellaLearn />)
    const section = screen.getByRole("heading", { name: "Learn Umbrella" }).closest("section")!
    const cards = within(section).getAllByRole("article")
    expect(cards).toHaveLength(6)
    expect(within(section).getByText("Offset pays first")).toBeInTheDocument()
    expect(within(section).getByText("Withdrawal window")).toBeInTheDocument()
    expect(section).not.toHaveTextContent(/first-loss/i)
  })

  // M3: on phones the six cards are one swipe row of compact cards reaching the screen edges; from sm the grid.
  it("is one edge-to-edge swipe row of 260px cards below sm, and the grid from sm", () => {
    render(<UmbrellaLearn />)
    const cards = screen.getAllByRole("article")
    const row = (cards[0]?.parentElement?.className ?? "").split(/\s+/)
    expect(row).toEqual(
      expect.arrayContaining(["flex", "overflow-x-auto", "snap-x", "snap-mandatory", "-mx-3", "px-3", "scroll-px-3"]),
    )
    expect(row).toEqual(expect.arrayContaining(["sm:mx-0", "sm:px-0", "sm:grid", "sm:grid-cols-2", "lg:grid-cols-3"]))
    for (const card of cards) {
      expect(card.className.split(/\s+/)).toEqual(expect.arrayContaining(["w-[260px]", "shrink-0", "snap-start", "sm:w-auto"]))
    }
  })

  it("shows one line of a card's body on phones, and Show more opens the rest", () => {
    render(<UmbrellaLearn />)
    const card = screen.getByText("Offset pays first").closest("article")
    if (!card) throw new Error("no Offset pays first card")
    const body = within(card).getByText(/Umbrella stake absorbs eligible losses/)
    expect(body.className.split(/\s+/)).toEqual(expect.arrayContaining(["line-clamp-1", "sm:line-clamp-none"]))
    const more = within(card).getByRole("button", { name: "Show more" })
    expect(more).toHaveAttribute("aria-expanded", "false")
    expect(more.className.split(/\s+/)).toContain("sm:hidden")
    fireEvent.click(more)
    expect(within(card).getByRole("button", { name: "Show less" })).toHaveAttribute("aria-expanded", "true")
    expect(body.className.split(/\s+/)).not.toContain("line-clamp-1")
  })
})
