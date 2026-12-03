import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { UmbrellaLearn } from "../UmbrellaLearn"

afterEach(cleanup)

// U3 (3 Dec 2026): Learn Umbrella is Portfolio's Learn section with four cards: how stake covers bad debt, cooldown and
// unstake, rewards, and slashing.
describe("UmbrellaLearn", () => {
  it("explains Umbrella in four cards under its heading, naming no figure", () => {
    render(<UmbrellaLearn />)
    const heading = screen.getByRole("heading", { level: 2, name: "Learn Umbrella" })
    const section = heading.closest("section")
    if (!section) throw new Error("no Learn Umbrella section")
    const cards = within(section).getAllByRole("article")
    expect(cards.map((card) => within(card).getByRole("heading", { level: 3 }).textContent)).toEqual([
      "Covering bad debt",
      "Cooldown and unstake",
      "Earning rewards",
      "Slashing risk",
    ])
    // The cooldown, the unstake window and the staking target are set per reserve and shown on the page.
    expect(section.textContent ?? "").not.toMatch(/\d/)
    expect(section).not.toHaveTextContent(/first-loss/i)
  })

  // M3: on phones the cards are one swipe row of compact cards reaching the screen edges; from sm the grid, which stays
  // two columns at lg so the four cards make two full rows.
  it("is one edge-to-edge swipe row of 260px cards below sm, and a two-column grid from sm", () => {
    render(<UmbrellaLearn />)
    const cards = screen.getAllByRole("article")
    const row = (cards[0]?.parentElement?.className ?? "").split(/\s+/)
    expect(row).toEqual(
      expect.arrayContaining(["flex", "overflow-x-auto", "snap-x", "snap-mandatory", "-mx-3", "px-3", "scroll-px-3"]),
    )
    expect(row).toEqual(expect.arrayContaining(["sm:mx-0", "sm:px-0", "sm:grid", "sm:grid-cols-2"]))
    expect(row).not.toContain("lg:grid-cols-3")
    for (const card of cards) {
      expect(card.className.split(/\s+/)).toEqual(expect.arrayContaining(["w-[260px]", "shrink-0", "snap-start", "sm:w-auto"]))
    }
  })

  it("shows one line of a card's body on phones, and Show more opens the rest", () => {
    render(<UmbrellaLearn />)
    const card = screen.getByText("Slashing risk").closest("article")
    if (!card) throw new Error("no Slashing risk card")
    const body = within(card).getByText(/Every staker in that reserve loses the same percentage/)
    expect(body.className.split(/\s+/)).toEqual(expect.arrayContaining(["line-clamp-1", "sm:line-clamp-none"]))
    const more = within(card).getByRole("button", { name: "Show more" })
    expect(more).toHaveAttribute("aria-expanded", "false")
    expect(more.className.split(/\s+/)).toContain("sm:hidden")
    fireEvent.click(more)
    expect(within(card).getByRole("button", { name: "Show less" })).toHaveAttribute("aria-expanded", "true")
    expect(body.className.split(/\s+/)).not.toContain("line-clamp-1")
  })
})
