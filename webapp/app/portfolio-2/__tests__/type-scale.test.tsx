import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("@/app/lib/i18n/use-translation", () => ({
  useTranslation: () => ({ t: (key: string) => key, language: "en" }),
}))

import { LearnSection } from "../learn-section"
import { ListHeading, ListRow, RowLinkAction, TabStat } from "../list-primitives"
import { AccountAction, AccountFigure, AccountHealthFigure } from "../tabs/account-table"

afterEach(cleanup)

const read = (file: string) => readFileSync(resolve(__dirname, "..", file), "utf8")

// P28 (3 Dec 2026): one type scale, so nothing competes with the balance. Section titles are 16px medium, the
// Wallet/Earn/Borrow/Loop tabs 14px medium (muted until chosen), table text 13px in 48px rows with h-8 13px row
// buttons, and stat labels 12px muted. It replaces P1's 18/20px sub-headings.
describe("Portfolio 2's type scale", () => {
  it("titles a list's section at 16px medium", () => {
    render(<ListHeading title="Tokens" note="3 assets" />)
    const heading = screen.getByRole("heading", { level: 3, name: "Tokens" })
    expect(heading.className).toContain("text-[16px]")
    expect(heading.className).toContain("font-medium")
    expect(heading.className).not.toContain("text-[20px]")
  })

  it("titles Learn Avana and For you as sections, with Learn's card titles under them", () => {
    render(<LearnSection />)
    const learn = screen.getByRole("heading", { level: 2, name: "Learn Avana" })
    expect(learn.className).toContain("text-[16px]")
    expect(learn.className).toContain("font-medium")
    for (const title of screen.getAllByRole("heading", { level: 3 })) expect(title.className).toContain("text-[14px]")
    expect(read("for-you.tsx")).toContain('id="for-you-title" className="text-[16px] font-medium text-foreground"')
  })

  it("draws the Wallet/Earn/Borrow/Loop tabs at 14px medium", () => {
    expect(read("portfolio-2-client.tsx")).toContain('tabClassName="text-[14px] font-medium md:text-[14px]"')
  })

  it("labels a stat at 12px muted", () => {
    const stat = render(<TabStat label="Total supplied" value="$1.20M" />).container.firstElementChild!
    expect(stat.children[0]!.className).toBe("text-[12px] text-muted-foreground")
  })

  it("draws a list row at 13px over 12px in a 48px row, ending on a 13px action", () => {
    const { container } = render(
      <ListRow
        icon={<span />}
        title="USDC"
        subtitle="USD Coin"
        figure="$1,000"
        caption="In range"
        action={<RowLinkAction href="/lend" label="Deposit" />}
      />,
    )
    expect(container.firstElementChild!.className).toContain("min-h-12")
    expect(screen.getByText("USDC").className).toContain("text-[13px]")
    expect(screen.getByText("USD Coin").className).toContain("text-[12px]")
    expect(screen.getByText("$1,000").className).toContain("text-[13px]")
    expect(screen.getByText("In range").className).toContain("text-[12px]")
    expect(screen.getByRole("link", { name: "Deposit" }).className).toContain("text-[13px]")
  })

  it("draws an account table's figures at 13px and its row buttons at h-8 and 13px", () => {
    render(
      <>
        <AccountFigure value="$1,000" caption="USDC · 4.10% APR" />
        <AccountFigure value="12.5%" toneClassName="text-success" />
        <AccountHealthFigure value={1.74} />
        <AccountHealthFigure value={null} />
        <AccountAction href="/borrow" icon="borrow" label="Borrow" primary />
      </>,
    )
    expect(screen.getByText("$1,000").className).toContain("text-[13px]")
    expect(screen.getByText("USDC · 4.10% APR").className).toContain("text-[12px]")
    // A tone colours the figure itself, so the cell's white text in dark mode does not cover it.
    expect(screen.getByText("12.5%").className).toBe("text-success")
    expect(screen.getByText("12.5%").parentElement!.className).toContain("text-[13px]")
    expect(screen.getByText("1.74").parentElement!.className).toContain("text-[13px]")
    expect(screen.getByText("No debt").className).toContain("text-[13px]")
    const button = screen.getByRole("link", { name: "Borrow" })
    expect(button.className).toContain("h-8")
    expect(button.className).toContain("text-[13px]")
    expect(button.className).not.toContain("text-[14px]")
    expect(button.className).not.toContain("h-auto")
  })
})
