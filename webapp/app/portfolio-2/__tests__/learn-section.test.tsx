import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { LearnSection } from "../learn-section"

afterEach(cleanup)

// M3: on phones Learn Avana's six cards are one swipe row of compact cards reaching the screen edges; from sm the grid.
describe("Learn Avana", () => {
  it("is one edge-to-edge swipe row of 260px cards below sm, and the grid from sm", () => {
    render(<LearnSection />)
    const cards = screen.getAllByRole("article")
    expect(cards).toHaveLength(6)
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
    render(<LearnSection />)
    const card = screen.getByText("Keep your LP position").closest("article")
    if (!card) throw new Error("no Keep your LP position card")
    const body = within(card).getByText(/Borrow against your LP tokens/)
    expect(body.className.split(/\s+/)).toEqual(expect.arrayContaining(["text-[13px]", "line-clamp-1", "sm:line-clamp-none"]))
    const more = within(card).getByRole("button", { name: "Show more" })
    expect(more).toHaveAttribute("aria-expanded", "false")
    expect(more.className.split(/\s+/)).toContain("sm:hidden")
    fireEvent.click(more)
    expect(within(card).getByRole("button", { name: "Show less" })).toHaveAttribute("aria-expanded", "true")
    expect(body.className.split(/\s+/)).not.toContain("line-clamp-1")
  })
})
