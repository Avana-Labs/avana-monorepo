import { cleanup, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { LearnSection, type LearnCard } from "@/app/components/learn-section"
import { Coins } from "@/app/components/icons"
import { LearnSection as PortfolioLearn } from "@/app/portfolio-2/learn-section"
import { UmbrellaLearn } from "@/app/umbrella/_detail/UmbrellaLearn"

afterEach(cleanup)

const classes = (element: Element | null | undefined) => (element?.className ?? "").split(/\s+/).filter(Boolean)

function cards(count: number): LearnCard[] {
  return Array.from({ length: count }, (_, index) => ({ title: `Card ${index}`, body: `Body ${index}`, icon: Coins }))
}

/** The section's title, its row of cards and each card's parts, as class lists. */
function shape(section: HTMLElement) {
  const articles = within(section).getAllByRole("article")
  return {
    title: classes(within(section).getByRole("heading", { level: 2 })),
    row: classes(articles[0]?.parentElement).filter((name) => name !== "lg:grid-cols-3"),
    cards: articles.map((article) => ({
      card: classes(article),
      title: classes(within(article).getByRole("heading", { level: 3 })),
      body: classes(article.querySelector("p")),
      more: classes(within(article).getByRole("button")),
    })),
  }
}

// U3 (3 Dec 2026): Portfolio's Learn Avana and Umbrella's Learn Umbrella are one component with each page's own cards.
describe("LearnSection", () => {
  it("draws Portfolio's and Umbrella's Learn sections alike", () => {
    render(
      <>
        <PortfolioLearn />
        <UmbrellaLearn />
      </>,
    )
    const avana = screen.getByRole("heading", { level: 2, name: "Learn Avana" }).closest("section")
    const umbrella = screen.getByRole("heading", { level: 2, name: "Learn Umbrella" }).closest("section")
    if (!avana || !umbrella) throw new Error("a Learn section is missing")
    const portfolioShape = shape(avana)
    const umbrellaShape = shape(umbrella)
    expect(umbrellaShape.title).toEqual(portfolioShape.title)
    expect(umbrellaShape.row).toEqual(portfolioShape.row)
    for (const card of umbrellaShape.cards) expect(card).toEqual(portfolioShape.cards[0])
  })

  it("takes three columns from lg only when the cards fill whole rows of three", () => {
    for (const [count, three] of [
      [6, true],
      [3, true],
      [4, false],
      [2, false],
    ] as const) {
      render(<LearnSection title="Learn" cards={cards(count)} />)
      const row = classes(screen.getAllByRole("article")[0]?.parentElement)
      expect(row, `${count} cards`).toContain("sm:grid-cols-2")
      expect(row.includes("lg:grid-cols-3"), `${count} cards`).toBe(three)
      cleanup()
    }
  })
})
