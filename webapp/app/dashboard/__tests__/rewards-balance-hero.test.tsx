import { render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { DisplayPreferencesProvider } from "@/app/components/display-preferences"
import { PortfolioRewardsCards } from "@/app/dashboard/_rewards-components/rewards-balance-hero"

vi.mock("@/app/lib/i18n/use-translation", () => ({
  useTranslation: () => ({ t: (value: string) => value, language: "EN" }),
}))

describe("rewards cards", () => {
  it("show the earned and claimable totals in AVA with the Avana logo", () => {
    const { container } = render(
      <DisplayPreferencesProvider>
        <PortfolioRewardsCards earnedAmount={1250} claimableAmount={300} />
      </DisplayPreferencesProvider>,
    )
    expect(screen.getByText("1,250 AVA")).toBeTruthy()
    expect(screen.getByText("300 AVA")).toBeTruthy()
    expect(container.textContent).not.toMatch(/pts|PTS/)
    const sources = [...container.querySelectorAll("img")].map((img) => img.getAttribute("src") ?? "")
    expect(sources.length).toBe(2)
    for (const src of sources) expect(src).toBe("/asset-icons/w128/ava.webp?v=6")
  })

  it("keeps Redeem AVA in the pinned bar below lg, and in the card from lg", () => {
    render(
      <DisplayPreferencesProvider>
        <PortfolioRewardsCards variant="hero" phoneBar claimableAmount={300} claimHref="/rewards/redeem" />
      </DisplayPreferencesProvider>,
    )
    const cardAction = screen.getByRole("link", { name: "Redeem AVA" }).parentElement
    expect(cardAction).toHaveClass("max-lg:hidden")
  })
})
