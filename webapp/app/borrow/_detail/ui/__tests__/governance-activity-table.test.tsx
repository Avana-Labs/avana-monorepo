import { cleanup, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { AboutCard } from "@/app/lib/borrow-detail"

vi.mock("next/navigation", () => ({
  usePathname: () => "/borrow/assets/usdc",
  useRouter: () => ({ push: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({
  useTranslation: () => ({ t: (key: string) => key, language: "en" }),
}))
vi.mock("@/app/lib/network-mode/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/network-mode/client")>()),
  useNetworkMode: () => "sandbox",
}))

import { AboutNewsSection } from "../AboutNewsSection"

afterEach(cleanup)

const change = { previous: "$100M", current: "$120M", source: "Risk parameter review", executor: "Governance executor" }
const about: AboutCard = {
  description: "A token.",
  stats: [],
  history: [],
  governanceParameters: {
    parameters: [{ id: "collateralFactor", label: "Collateral factor", value: "75.00%" }],
    changelog: [
      { id: "a", parameter: "Supply cap", date: "2026-03-01", ...change },
      { id: "b", parameter: "Borrow cap", date: "2026-02-01", ...change },
    ],
  },
}

// Rows stacked three lines, caps read "$21M" beside "$25.0M" and Sandbox dates linked a
// simulated transaction on Etherscan.
describe("Governance Activity", () => {
  const mixed: AboutCard = {
    ...about,
    governanceParameters: {
      parameters: [],
      changelog: [
        {
          id: "c",
          parameter: "Supply cap",
          date: "2026-03-01",
          previous: "$21M",
          current: "$25.0M",
          source: "Risk parameter review",
          executor: "Governance executor",
          href: "https://etherscan.io/tx/0xabc",
        },
      ],
    },
  }

  it("writes every amount at the page's two decimals", () => {
    render(<AboutNewsSection about={mixed} hideParameters />)
    const table = within(screen.getByRole("region", { name: "Governance activity" })).getByRole("table")
    expect(within(table).getAllByText("$21.00M").length).toBeGreaterThan(0)
    expect(within(table).getAllByText("$25.00M").length).toBeGreaterThan(0)
    expect(within(table).queryByText("$21M")).toBeNull()
  })

  it("keeps a long cap whole on two lines at most, and the sub-line inside its own column", () => {
    const cap: AboutCard = {
      ...about,
      governanceParameters: {
        parameters: [],
        changelog: [
          {
            id: "d",
            parameter: "Draw cap",
            date: "2026-03-01",
            previous: "10000000",
            current: "12000000",
            source: "Reserve configuration update",
            executor: "Governance executor",
          },
        ],
      },
    }
    render(<AboutNewsSection about={cap} hideParameters capUnit="USDC" />)
    const table = within(screen.getByRole("region", { name: "Governance activity" })).getByRole("table")
    const previous = within(table).getAllByText("10,000,000 USDC").find((node) => node.closest("td")?.title)!
    expect(previous.className).toContain("line-clamp-2")
    expect(previous.closest("td")!.className).not.toContain("truncate")
    const subLine = within(table).getByText("Reserve configuration update · Governance")
    expect(subLine.className).toContain("truncate")
    expect(subLine.className).not.toContain("200%")
  })
})
