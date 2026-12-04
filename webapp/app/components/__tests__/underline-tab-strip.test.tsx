import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { TAB_COUNT_BADGE_CLASS, UnderlineTabStrip } from "../tab-primitives"

afterEach(cleanup)

const read = (file: string) => readFileSync(resolve(__dirname, "..", "..", file), "utf8")
const words = (value: string | null | undefined) => (value ?? "").split(/\s+/)

// P34b (3 Dec 2026): every underline tab set takes the header nav's tab style: the active underline in Avana cyan, as
// the header's active link, and the counts in light-cyan badges with cyan figures.
describe("Underline tabs", () => {
  it("underlines the active tab in Avana cyan, not black", () => {
    render(
      <UnderlineTabStrip
        items={[
          { id: "a", label: "Season 1" },
          { id: "b", label: "Referral" },
        ]}
        value="a"
        onChange={() => {}}
        ariaLabel="Tabs"
      />,
    )
    const active = screen.getByRole("tab", { name: "Season 1" })
    expect(words(active.className)).toContain("after:bg-brand")
    expect(words(active.className)).not.toContain("after:bg-foreground")
    expect(words(screen.getByRole("tab", { name: "Referral" }).className)).not.toContain("after:bg-brand")
  })

  it("draws a tab's count in a light-cyan badge with cyan figures", () => {
    render(
      <UnderlineTabStrip
        items={[
          { id: "wallet", label: "Wallet", count: 11 },
          { id: "lend", label: "Earn", count: 8 },
        ]}
        value="wallet"
        onChange={() => {}}
        ariaLabel="Portfolio tabs"
      />,
    )
    const badge = screen.getByText("11")
    expect(badge.className).toBe(TAB_COUNT_BADGE_CLASS)
    expect(words(badge.className)).toEqual(expect.arrayContaining(["bg-brand-soft", "text-brand-soft-foreground"]))
    expect(words(badge.className)).not.toContain("bg-card")
    expect(screen.getByText("8").className).toBe(TAB_COUNT_BADGE_CLASS)
  })

  it("is the tab strip of Portfolio and Rewards, and Borrow's Collateral/Borrowable tabs share its cyan underline", () => {
    expect(read("portfolio-2/portfolio-2-client.tsx")).toContain("items={tabs}")
    expect(read("rewards/rewards-page-client.tsx")).toContain("<UnderlineTabStrip")
    expect(read("borrow/components/collateral-pools-table.tsx")).toContain('"border-brand text-foreground"')
  })

  // V13: the summary beside the strip ("Equity…", "Collateral…", "Supplied…") is gone; each tab opens on its own figures.
  it("keeps Portfolio's tab strip to its tabs, with no summary beside it", () => {
    const client = read("portfolio-2/portfolio-2-client.tsx")
    expect(client).not.toContain("tabSummary")
    expect(client).not.toContain('(tab === "wallet" || tab === "lend") && "max-sm:hidden"')
  })
})
