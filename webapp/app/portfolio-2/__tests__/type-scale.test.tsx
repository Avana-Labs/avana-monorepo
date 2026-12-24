import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("@/app/lib/i18n/use-translation", () => ({
  useTranslation: () => ({ t: (key: string) => key, language: "en" }),
}))

import {
  HERO_FIGURE_CLASS,
  HERO_LABEL_CLASS,
  ROW_BUTTON_CLASS,
  SECTION_TITLE_CLASS,
  STAT_LABEL_CLASS,
  TAB_CLASS,
  TABLE_CAPTION_CLASS,
  TABLE_CELL_CLASS,
  TABLE_HEADER_ROW_CLASS,
  TABLE_ROW_CLASS,
} from "@/app/lib/ui/type-scale"
import { LearnSection } from "../learn-section"
import { ListHeading, TabStat } from "../list-primitives"
import { AccountAction, AccountFigure, AccountHealthFigure, AccountTable, AccountTableRow } from "../tabs/account-table"

afterEach(cleanup)

const read = (file: string) => readFileSync(resolve(__dirname, "..", file), "utf8")

// P28 (3 Dec 2026): one type scale, so nothing competes with the balance. Section titles are 16px medium, the
// Wallet/Earn/Borrow/Loop tabs 14px medium (muted until chosen), and stat labels 12px muted. It replaces P1's 18/20px
// sub-headings. DS1: tables take the Loop table's size, 15px text over 13px captions in 66px rows, with h-7 13px row
// buttons.
describe("Portfolio 2's type scale", () => {
  // UX4, C22 (Josue, 7 Dec 2026): section titles at 17px, 18px from md, normal weight: a notch over the 15/16px text.
  it("titles a list's section at 17/18px regular, a notch over the body text (C22)", () => {
    render(<ListHeading title="Tokens" note="3 assets" />)
    const heading = screen.getByRole("heading", { level: 3, name: "Tokens" })
    expect(heading.className.split(" ")).toEqual(
      expect.arrayContaining(["text-[17px]", "md:text-[18px]", "font-normal"]),
    )
    expect(heading.className).not.toContain("font-medium")
    expect(heading.className).not.toContain("text-[20px]")
  })

  it("titles Learn Avana and For you as sections, with Learn's card titles under them", () => {
    render(<LearnSection />)
    const learn = screen.getByRole("heading", { level: 2, name: "Learn Avana" })
    expect(learn.className.split(" ")).toEqual(expect.arrayContaining(["text-[17px]", "md:text-[18px]", "font-normal"]))
    for (const title of screen.getAllByRole("heading", { level: 3 })) expect(title.className).toContain("text-[14px]")
    // For you: no title from md (its cards sit in a gray panel, 21 Dec); on a phone a small section title over the
    // one-card row (23 Dec), at Learn's size.
    expect(read("for-you.tsx")).toMatch(/className="mb-5 flex items-center justify-between gap-3 md:hidden"[\s\S]*?<h2 className=\{SECTION_TITLE_CLASS\}>/)
  })

  it("draws the Wallet/Earn/Borrow/Loop tabs at the section title's 17/18px regular", () => {
    // C24: on a phone the four tabs fill the row in equal columns.
    expect(read("portfolio-2-client.tsx")).toContain("tabClassName={cn(TAB_CLASS, TAB_FILL_CLASS)}")
    expect(TAB_CLASS).toBe("text-[17px] font-normal md:text-[18px]")
  })

  it("labels a stat at 12px muted", () => {
    const stat = render(<TabStat label="Total supplied" value="$1.20M" />).container.firstElementChild!
    expect(stat.children[0]!.className).toBe("text-[12px] text-muted-foreground")
  })

  // P32: every tab's list is the one table, so a list row is a table row; DS1: 15px over 13px in a 66px row, ending on
  // a 13px row button.
  it("draws a table row at 15px over 13px in a 66px row, ending on a 13px row button", () => {
    render(
      <AccountTable columns={[{ id: "value", label: "Value", kind: "metric", showFrom: "phone" }]}>
        <AccountTableRow
          icon={<span />}
          title="USDC"
          subtitle="USD Coin"
          href="/earn"
          linkLabel="Deposit USDC"
          cells={[<AccountFigure key="value" value="$1,000" caption="In range" />]}
          action={<AccountAction href="/earn" icon="deposit" label="Deposit" primary />}
        />
      </AccountTable>,
    )
    expect(screen.getByTestId("portfolio2-account-row").className).toContain("h-[66px]")
    expect(screen.getByText("USDC").className).toContain("text-[15px]")
    expect(screen.getByText("USD Coin").className).toContain("text-[13px]")
    expect(screen.getByText("$1,000").parentElement!.className).toContain("text-[15px]")
    expect(screen.getByText("In range").className).toContain("text-[13px]")
    const button = screen.getByRole("link", { name: "Deposit" })
    expect(button.className).toContain("text-[13px]")
    expect(button.className).toContain("h-7")
    expect(screen.getByRole("link", { name: "Deposit USDC" }).getAttribute("href")).toBe("/earn")
  })

  it("draws an account table's figures at 15px and its row buttons at h-7 and 13px", () => {
    render(
      <>
        <AccountFigure value="$1,000" caption="USDC · 4.10% APY" />
        <AccountFigure value="12.5%" toneClassName="text-success" />
        <AccountHealthFigure value={1.74} />
        <AccountHealthFigure value={null} />
        <AccountAction href="/borrow" icon="borrow" label="Borrow" primary />
      </>,
    )
    expect(screen.getByText("$1,000").parentElement!.className).toContain("text-[15px]")
    expect(screen.getByText("USDC · 4.10% APY").className).toContain("text-[13px]")
    // A tone colours the figure itself, so the cell's white text in dark mode does not cover it.
    expect(screen.getByText("12.5%").className).toContain("text-success")
    expect(screen.getByText("12.5%").parentElement!.className).toContain("text-[15px]")
    expect(screen.getByText("1.74").parentElement!.className).toContain("text-[15px]")
    expect(screen.getByText("No debt").parentElement!.className).toContain("text-[15px]")
    const button = screen.getByRole("link", { name: "Borrow" })
    expect(button.className).toContain("h-7")
    expect(button.className).toContain("text-[13px]")
    expect(button.className).not.toContain("text-[14px]")
    expect(button.className).not.toContain("h-auto")
  })

  // U1 (3 Dec 2026): the scale moved to a shared module (lib/ui/type-scale) with the same classes, for every page that
  // takes it.
  it("keeps P25's and P28's classes in the shared module, with DS1's table size", () => {
    // P29: the balance a quarter smaller than P25's 34/40px.
    expect(HERO_FIGURE_CLASS).toBe("text-[26px] font-normal tracking-[-0.02em] md:text-[30px]")
    expect(HERO_LABEL_CLASS).toBe("text-[14px] font-normal leading-5 text-muted-foreground")
    expect(SECTION_TITLE_CLASS).toBe("text-[17px] font-normal text-foreground md:text-[18px]")
    expect(STAT_LABEL_CLASS).toBe("text-[12px] text-muted-foreground")
    expect(TABLE_ROW_CLASS).toBe("h-[66px]")
    expect(TABLE_CELL_CLASS).toContain("text-[15px]")
    expect(TABLE_CAPTION_CLASS).toContain("text-[13px]")
    for (const size of ["h-[34px]", "text-[13px]", "[&>th]:h-[34px]", "[&>th]:text-[13px]"]) {
      expect(TABLE_HEADER_ROW_CLASS.split(" ")).toContain(size)
    }
    expect(ROW_BUTTON_CLASS.split(" ")).toEqual(expect.arrayContaining(["h-7", "text-[13px]", "min-w-[88px]"]))
  })
})
