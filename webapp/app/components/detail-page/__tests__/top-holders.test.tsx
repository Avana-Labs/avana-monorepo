import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { TopHoldersSection, type TopHolder } from "../top-holders"
import { openPickerMenu, pickerMenuLabels, pickFromMenu } from "../../__tests__/picker-menu-test-utils"

vi.mock("@/app/components/display-preferences", () => ({
  useOptionalLocaleDisplayPreferences: () => ({ currency: "USD", language: "EN" }),
}))

afterEach(cleanup)

const NOW_MS = 1_800_000_000_000

const holders: TopHolder[] = Array.from({ length: 23 }, (_, index) => ({
  address: `0x${String(index + 1).padStart(40, "0")}`,
  amount: 1_000 - index * 10,
  valueUsd: 1_000 - index * 10,
  lastActivityAt: NOW_MS / 1000 - 3 * 86_400,
}))

describe("TopHoldersSection", () => {
  it("names the table per product, numbers its rows and pages ten at a time with the shared pager", () => {
    render(<TopHoldersSection variant="depositors" holders={holders} symbol="USDC" nowMs={NOW_MS} />)
    const section = screen.getByTestId("top-holders-depositors")
    expect(within(section).getByRole("heading", { name: "Top Depositors" })).toBeInTheDocument()
    expect(within(section).getByRole("columnheader", { name: "#" })).toBeInTheDocument()
    expect(within(section).getAllByRole("row")).toHaveLength(11)
    expect(within(section).queryByText(/See more/i)).toBeNull()
    const pager = within(section).getByRole("navigation", { name: "Top Depositors pagination" })
    fireEvent.click(within(pager).getByRole("button", { name: "Next page" }))
    expect(within(section).getByText("11")).toBeInTheDocument()
  })

  it("shows the latest activity as a localized relative time", () => {
    render(<TopHoldersSection variant="borrowers" holders={holders.slice(0, 1)} nowMs={NOW_MS} />)
    expect(screen.getByRole("heading", { name: "Top Borrowers" })).toBeInTheDocument()
    expect(screen.getByText("3d ago")).toBeInTheDocument()
  })
})

/** The classes of an element, as a list. */
const classesOf = (element: Element | null | undefined) => element?.getAttribute("class")?.split(" ") ?? []

describe("TopHoldersSection on phones and narrow columns (M12)", () => {
  // C49 (Josue 7 Dec 2026): a phone row is #, the holder and one figure its header's menu picks, as the list tables.
  it("fits a phone: #, the holder, then one figure its header's menu picks (the share first)", () => {
    // QA, 3 Dec 2026: at 390px the 640px-wide Top Addresses table was cut on the right ("Collatera…").
    render(<TopHoldersSection variant="collateral" holders={holders.slice(0, 3)} nowMs={NOW_MS} />)
    const table = within(screen.getByTestId("top-holders-collateral")).getByRole("table")
    expect(table.className).not.toMatch(/min-w-/)
    expect(table.parentElement!.className).not.toMatch(/overflow-x-auto/)

    const [header, firstRow] = within(table).getAllByRole("row")
    // A USD position (LP collateral) has no Value column: its amount column is the value.
    expect(Array.from(header!.children)).toHaveLength(6)
    const [indexHeader, , phoneHeader, shareHeader, amountHeader] = Array.from(header!.children)
    const [indexCell, holder, phoneCell, share, amount] = Array.from(firstRow!.children)
    // The # shows on phones too, 28px at the strip's start.
    expect(classesOf(indexHeader)).not.toContain("hidden")
    expect(classesOf(indexCell)).not.toContain("hidden")
    expect(holder!.textContent).toBe("0x0000…0001")
    // The phone figure column: phones only, right-aligned, ending the strip; the share first.
    expect(classesOf(phoneHeader)).toEqual(expect.arrayContaining(["sm:hidden", "max-sm:rounded-r-lg", "text-right"]))
    expect(classesOf(phoneCell)).toEqual(expect.arrayContaining(["sm:hidden", "text-right"]))
    const trigger = phoneHeader!.querySelector("[data-testid=phone-figure-menu]")!
    expect(trigger.textContent).toBe("Share of collateral")
    expect(phoneCell!.textContent).toMatch(/^\d+\.\d{2}%$/)
    expect(share!.textContent).toContain(phoneCell!.textContent)
    for (const column of [shareHeader, amountHeader, share, amount]) expect(classesOf(column)).toContain("max-sm:hidden")
    expect(classesOf(amountHeader)).toEqual(expect.arrayContaining(["sm:max-md:rounded-r-lg", "lg:max-xl:rounded-r-lg"]))

    // The menu lists the holder's figures; Value shows the position's value in every row.
    openPickerMenu(trigger)
    expect(pickerMenuLabels()).toEqual(["Share of collateral", "Value", "Latest activity"])
    pickFromMenu(trigger, "Value")
    const [, row] = within(table).getAllByRole("row")
    expect(row!.children[2]!.textContent).toBe(row!.children[4]!.textContent)
    expect(trigger.textContent).toBe("Value")
  })

  it("shows only whole columns: the amount and its value from sm, Latest activity where every column fits (md, xl)", () => {
    render(<TopHoldersSection variant="depositors" holders={holders.slice(0, 2)} symbol="USDC" nowMs={NOW_MS} />)
    const table = within(screen.getByTestId("top-holders-depositors")).getByRole("table")
    const cols = Array.from(table.querySelectorAll("col"))
    const [header, firstRow] = within(table).getAllByRole("row")
    const headers = Array.from(header!.children)
    const cells = Array.from(firstRow!.children)
    expect(cols).toHaveLength(7)
    expect(headers).toHaveLength(7)
    expect(cells).toHaveLength(7)
    expect(headers.map((cell) => cell.textContent)).toEqual([
      "#",
      "Holder",
      "Share of deposits",
      expect.stringMatching(/^Share of deposits/),
      "Deposited",
      "Value",
      "Latest activity",
    ])

    // Each column hides with its <col>, so the widths left map to the columns left.
    const hidden = (element: Element) => classesOf(element).filter((name) => /(^|:)hidden$/.test(name)).sort()
    cols.slice(1).forEach((col, index) => {
      expect(hidden(headers[index + 1]!)).toEqual(hidden(col))
      expect(hidden(cells[index + 1]!)).toEqual(hidden(col))
    })
    expect(hidden(cols[2]!)).toEqual(["sm:hidden"])
    expect(hidden(cols[3]!)).toEqual(["max-sm:hidden"])
    expect(hidden(cols[4]!)).toEqual(["max-sm:hidden"])
    expect(hidden(cols[5]!)).toEqual(["max-sm:hidden"])
    expect(hidden(cols[6]!)).toEqual(["lg:max-xl:hidden", "max-md:hidden"])

    // The widths of the columns each width shows add up to 92% beside the 48px # column; on phones the holder takes
    // what the 28px # and the figure leave.
    const width = (col: Element, prefix: string) => {
      const match = classesOf(col).find((name) => name.startsWith(`${prefix}w-[`))
      return match ? Number(match.slice(prefix.length + 3, -2)) : 0
    }
    const [index, holder, , share, amount, value, activity] = cols
    expect(classesOf(index)).toEqual(expect.arrayContaining(["w-7", "sm:w-12"]))
    expect(classesOf(holder)).toContain("max-sm:w-auto")
    for (const tier of ["sm:max-md:", "lg:max-xl:"]) {
      expect(width(holder!, tier) + width(share!, tier) + width(amount!, tier) + width(value!, tier)).toBe(92)
    }
    expect(
      width(holder!, "") + width(share!, "") + width(amount!, "") + width(value!, "") + width(activity!, ""),
    ).toBe(92)

    // The amount carries its token's icon; a phone's menu offers it with the token's own label.
    expect(cells[4]!.textContent).toMatch(/USDC$/)
    expect(cells[4]!.querySelector("img, svg, [data-token-icon]")).not.toBeNull()
    const trigger = headers[2]!.querySelector("[data-testid=phone-figure-menu]")!
    pickFromMenu(trigger, "Deposited")
    expect(within(table).getAllByRole("row")[1]!.children[2]!.textContent).toBe(cells[4]!.textContent)
  })

  it("draws in the Activity History's look: 13px text, one-line rows, 14px figures, no row lines", () => {
    render(<TopHoldersSection variant="depositors" holders={holders.slice(0, 2)} symbol="USDC" nowMs={NOW_MS} />)
    const table = within(screen.getByTestId("top-holders-depositors")).getByRole("table")
    expect(classesOf(table)).toEqual(expect.arrayContaining(["text-[13px]", "table-fixed"]))
    const [, firstRow] = within(table).getAllByRole("row")
    expect(classesOf(firstRow)).not.toContain("h-[66px]")
    for (const cell of Array.from(firstRow!.children)) {
      expect(classesOf(cell)).toEqual(expect.arrayContaining(["py-2.5", "align-middle"]))
      expect(classesOf(cell).filter((name) => /^border-b/.test(name))).toEqual([])
    }
    const share = firstRow!.children[2]!.querySelector("span.font-data")
    expect(classesOf(share)).toContain("text-[14px]")
  })
})
