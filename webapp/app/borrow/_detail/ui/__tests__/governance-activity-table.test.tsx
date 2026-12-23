import { cleanup, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { AboutCard } from "@/app/lib/borrow-detail"
import { openPickerMenu, pickerMenuLabels, pickFromMenu } from "@/app/components/__tests__/picker-menu-test-utils"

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

const classesOf = (element: Element | null | undefined) => element?.getAttribute("class")?.split(" ") ?? []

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

// Governance Activity keeps its 13px text and its two-line parameter cell, in the Activity History's rows.
describe("Governance Activity's rows", () => {
  it("have no line between them and 10px above and below each cell", () => {
    render(<AboutNewsSection about={about} hideParameters />)
    const table = within(screen.getByRole("region", { name: "Governance activity" })).getByRole("table")
    expect(classesOf(table)).toContain("text-[13px]")
    expect(classesOf(table.querySelector("tbody")).filter((name) => name.startsWith("divide-"))).toEqual([])
    const [, firstRow] = within(table).getAllByRole("row")
    const cells = Array.from(firstRow!.children)
    expect(cells).toHaveLength(6)
    for (const cell of cells) {
      expect(classesOf(cell)).toContain("py-2.5")
      expect(classesOf(cell)).not.toContain("py-3")
    }
    // The parameter's name over its 12px source line.
    const parameter = within(firstRow!).getByRole("rowheader")
    expect(within(parameter).getByText("Pledge capacity")).toBeInTheDocument()
    expect(classesOf(within(parameter).getByText("Risk parameter review · Governance"))).toContain("text-[12px]")
  })

  // C49 (Josue 7 Dec 2026): a phone row is #, the parameter and one figure its header's menu picks, Current first.
  it("fit a phone: #, the parameter and one figure its header's menu picks", () => {
    render(<AboutNewsSection about={about} hideParameters />)
    const table = within(screen.getByRole("region", { name: "Governance activity" })).getByRole("table")
    const [header, firstRow] = within(table).getAllByRole("row")
    const headers = Array.from(header!.children)
    const cells = Array.from(firstRow!.children)
    expect(classesOf(headers[0])).not.toContain("hidden")
    expect(classesOf(cells[0])).not.toContain("hidden")
    expect(classesOf(headers[2])).toEqual(expect.arrayContaining(["sm:hidden", "max-sm:rounded-r-lg"]))
    expect(classesOf(cells[2])).toContain("sm:hidden")
    for (const column of [headers[3], headers[4], cells[3], cells[4]]) {
      expect(classesOf(column)).toEqual(expect.arrayContaining(["hidden", "sm:table-cell"]))
    }
    expect(cells[2]!.textContent).toBe(cells[4]!.textContent)
    const trigger = headers[2]!.querySelector("[data-testid=phone-figure-menu]")!
    openPickerMenu(trigger)
    expect(pickerMenuLabels()).toEqual(["Current", "Previous", "Date"])
    pickFromMenu(trigger, "Previous")
    expect(within(table).getAllByRole("row")[1]!.children[2]!.textContent).toBe(cells[3]!.textContent)
  })
})

// QA 22 Dec: rows stacked three lines (F10), caps read "$21M" beside "$25.0M" (F18) and Sandbox dates linked a
// simulated transaction on Etherscan (F16).
describe("Governance Activity (QA 22 Dec)", () => {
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

  it("cuts each line of a row on its own, so a row is two lines at most", () => {
    render(<AboutNewsSection about={mixed} hideParameters />)
    const table = within(screen.getByRole("region", { name: "Governance activity" })).getByRole("table")
    const parameter = within(table).getByRole("rowheader")
    expect(classesOf(within(parameter).getByText("Pledge capacity"))).toContain("truncate")
    expect(classesOf(within(parameter).getByText("Risk parameter review · Governance"))).toContain("truncate")
  })

  it("writes every amount at the page's two decimals", () => {
    render(<AboutNewsSection about={mixed} hideParameters />)
    const table = within(screen.getByRole("region", { name: "Governance activity" })).getByRole("table")
    expect(within(table).getAllByText("$21.00M").length).toBeGreaterThan(0)
    expect(within(table).getAllByText("$25.00M").length).toBeGreaterThan(0)
    expect(within(table).queryByText("$21M")).toBeNull()
  })

  it("links no explorer in the Sandbox", () => {
    render(<AboutNewsSection about={mixed} hideParameters />)
    const table = within(screen.getByRole("region", { name: "Governance activity" })).getByRole("table")
    expect(table.querySelector("a[href*='etherscan']")).toBeNull()
  })
})
