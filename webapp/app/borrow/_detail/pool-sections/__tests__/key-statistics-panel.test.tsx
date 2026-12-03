import { cleanup, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { KeyStatisticsPanel, splitKeyStats } from "@/app/borrow/_detail/pool-sections/KeyStatisticsPanel"

afterEach(cleanup)

const stat = (id: string, value = "1") => ({ id, label: id, value })

// L10: Key Statistics as four top-row figures and one card of compact rows under group labels.
describe("splitKeyStats", () => {
  it("keeps four figures or fewer in the top row, with no card", () => {
    const stats = [stat("a"), stat("b"), stat("c"), stat("d")]
    expect(splitKeyStats(stats, ["d"])).toEqual({ hero: stats, rest: [] })
  })

  it("puts the preferred figures on top, in their order, and the rest in the card", () => {
    const stats = [stat("tvl"), stat("fee"), stat("pledged"), stat("borrowed"), stat("capacity"), stat("used")]
    const { hero, rest } = splitKeyStats(stats, ["pledged", "borrowed", "capacity", "fee"])
    expect(hero.map((entry) => entry.id)).toEqual(["pledged", "borrowed", "capacity", "fee"])
    expect(rest.map((entry) => entry.id)).toEqual(["tvl", "used"])
  })

  it("tops the top row up to four when a preferred figure is missing", () => {
    const { hero, rest } = splitKeyStats([stat("tvl"), stat("fee"), stat("pledged"), stat("borrowed"), stat("used")], [
      "pledged",
      "borrowed",
      "capacity",
      "fee",
    ])
    expect(hero.map((entry) => entry.id)).toEqual(["pledged", "borrowed", "fee", "tvl"])
    expect(rest.map((entry) => entry.id)).toEqual(["used"])
  })
})

describe("KeyStatisticsPanel", () => {
  it("draws the title, the top row and one card with each group's rows, leaving out an empty group", () => {
    render(
      <KeyStatisticsPanel
        hero={[stat("Net APY", "8.00%"), stat("Max leverage", "5.00x")]}
        groups={[
          { id: "fees", label: "Fees", rows: [stat("Fee APR (24h)", "4.00%"), stat("Swap fee", "Stable fee")] },
          { id: "pool", label: "Collateral pool", rows: [] },
          { id: "debt", label: "Debt asset · GHO", rows: [stat("Borrow APY", "3.00%")] },
        ]}
      />,
    )
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("Key Statistics")
    expect(within(screen.getByTestId("key-stats-hero")).getAllByRole("article")).toHaveLength(2)
    const card = screen.getByTestId("key-stats-card")
    expect(card.className).toContain("md:grid-cols-2")
    expect(screen.queryByTestId("key-stats-group-pool")).toBeNull()
    expect(within(screen.getByTestId("key-stats-group-fees")).getByText("Fees")).toBeInTheDocument()
    expect(screen.getByTestId("key-stat-Swap fee")).toHaveTextContent("Stable fee")
    expect(screen.getByTestId("key-stat-Borrow APY")).toHaveTextContent("3.00%")
  })

  it("draws no card when every figure is in the top row", () => {
    render(<KeyStatisticsPanel hero={[stat("a")]} />)
    expect(screen.queryByTestId("key-stats-card")).toBeNull()
  })
})
