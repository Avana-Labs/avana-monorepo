import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (text: string) => text }) }))

import {
  PhoneFigureHeader,
  PhoneSubline,
  ScrollableTable,
  SortHeaderButton,
} from "@/app/components/market-table-primitives"
import {
  TABLE_COLUMN_PHONE_CLASS,
  TABLE_FIT_COL_CLASS,
  TABLE_FIT_MIN_WIDTH_CLASS,
  TABLE_PHONE_SUBLINE,
  fittedTableLayout,
  tableColumnLayout,
} from "@/app/lib/ui/table-row-hover"

afterEach(() => cleanup())

const classesOf = (element: Element | null | undefined) => (element?.getAttribute("class") ?? "").split(/\s+/)
/** jsdom normalizes "5.000%" to "5%". */
const pct = (width: string | undefined) => Number.parseFloat(width ?? "NaN")

const body = (
  <tbody>
    <tr>
      <td>1</td>
      <td>USDC</td>
      <td>4.58%</td>
      <td>$113.9M</td>
    </tr>
  </tbody>
)

// M1 (3 Dec 2026): Portfolio 2's tables pass a plain layout and must render exactly as before.
describe("ScrollableTable with a plain layout", () => {
  it("keeps its phone column widths, snapping and min width", () => {
    const layout = tableColumnLayout(["index", "identity", "compact", "metric"])
    const { container } = render(<ScrollableTable layout={layout}>{body}</ScrollableTable>)
    const cols = [...container.querySelectorAll("col")]
    expect(cols.map((col) => col.getAttribute("class"))).toEqual(layout.kinds.map((kind) => TABLE_COLUMN_PHONE_CLASS[kind]))
    expect(cols.map((col) => pct(col.style.width))).toEqual(layout.widths.map(pct))
    const table = container.querySelector("table")
    expect(classesOf(table)).toContain("max-md:!min-w-0")
    expect(table?.style.minWidth).toBe(`${layout.minWidth}px`)
    expect(classesOf(table?.parentElement)).toContain("max-md:snap-x")
  })
})

describe("ScrollableTable with a fitted layout", () => {
  const layout = fittedTableLayout({
    index: { kind: "index", from: "xl" },
    asset: { kind: "identity" },
    apy: { kind: "compact", phonePx: 156 },
    deposits: { kind: "metric", from: "sm" },
  })

  it("sizes each column per breakpoint and hides it below its own", () => {
    const { container } = render(<ScrollableTable layout={layout}>{body}</ScrollableTable>)
    const cols = [...container.querySelectorAll("col")]
    expect(cols).toHaveLength(4)
    cols.forEach((col, index) => {
      expect(col.getAttribute("class")).toContain(TABLE_FIT_COL_CLASS)
      // The xl width stays inline; the narrower breakpoints' widths come in as custom properties.
      expect(pct(col.style.width)).toBe(pct(layout.widths[index]))
      for (const [name, value] of Object.entries(layout.fit.columnVars[index] ?? {})) {
        expect(col.style.getPropertyValue(name)).toBe(value)
      }
    })
    expect(classesOf(cols[0])).toContain("max-xl:hidden")
    expect(classesOf(cols[3])).toContain("max-sm:hidden")
    expect(cols[2]?.style.getPropertyValue("--table-col-phone")).toBe(layout.fit.columnVars[2]?.["--table-col-phone"])
    expect(cols[3]?.style.getPropertyValue("--table-col-phone")).toBe("")
  })

  it("does not snap or scroll: each breakpoint takes its own min width and phones none", () => {
    const { container } = render(<ScrollableTable layout={layout}>{body}</ScrollableTable>)
    const table = container.querySelector("table")
    expect(table?.getAttribute("class")).toContain(TABLE_FIT_MIN_WIDTH_CLASS)
    expect(classesOf(table)).not.toContain("max-md:!min-w-0")
    expect(table?.style.getPropertyValue("--table-min-sm")).toBe(`${layout.fit.minWidths.sm}px`)
    expect(classesOf(table?.parentElement)).not.toContain("max-md:snap-x")
    expect(screen.queryByRole("button", { name: "Scroll table right" })).toBeNull()
  })
})

describe("phone figure header and sub-line", () => {
  it("shows the figure's own label from sm, and both labels on phones", () => {
    const onPrimary = vi.fn()
    const onSecondary = vi.fn()
    const { container } = render(
      <table>
        <thead>
          <tr>
            <th>
              <PhoneFigureHeader
                primary={<SortHeaderButton label="APY" active direction="desc" onClick={onPrimary} truncate />}
                secondary={
                  <SortHeaderButton label="Total Deposits" active={false} direction="desc" onClick={onSecondary} truncate />
                }
              />
            </th>
          </tr>
        </thead>
      </table>,
    )
    const [wide, phone] = [...(container.querySelector("th")?.children ?? [])]
    expect(classesOf(wide)).toContain("max-sm:hidden")
    expect(wide?.textContent).toBe("APY↓")
    expect(classesOf(phone)).toContain("sm:hidden")
    expect(classesOf(phone)).toContain("justify-end")
    expect(phone?.textContent).toBe("APY↓·Total Deposits")
    // Both phone labels sort their own column.
    const [, phonePrimary, phoneSecondary] = [...(container.querySelectorAll("button") ?? [])]
    if (phonePrimary) fireEvent.click(phonePrimary)
    if (phoneSecondary) fireEvent.click(phoneSecondary)
    expect(onPrimary).toHaveBeenCalledTimes(1)
    expect(onSecondary).toHaveBeenCalledTimes(1)
  })

  it("lets a truncating sort label end in an ellipsis, and leaves the default button as it was", () => {
    const { container } = render(
      <>
        <SortHeaderButton label="Total Deposits" active={false} direction="asc" onClick={() => {}} truncate />
        <SortHeaderButton label="Utilization" active={false} direction="asc" onClick={() => {}} />
      </>,
    )
    const [truncating, plain] = [...container.querySelectorAll("button")]
    expect(classesOf(truncating)).toEqual(expect.arrayContaining(["min-w-0", "max-w-full", "whitespace-nowrap"]))
    expect(classesOf(truncating?.querySelector("span"))).toContain("truncate")
    expect(classesOf(plain)).not.toContain("min-w-0")
    expect(plain?.querySelector("span")).toBeNull()
    expect(plain?.textContent).toBe("Utilization")
  })

  it("draws the second figure as the 12px muted phone sub-line", () => {
    const { container } = render(<PhoneSubline>$113.9M</PhoneSubline>)
    const line = container.firstElementChild
    expect(line?.getAttribute("class")).toBe(TABLE_PHONE_SUBLINE)
    expect(classesOf(line)).toEqual(expect.arrayContaining(["text-xs", "text-muted-foreground", "tabular-nums", "sm:hidden"]))
    expect(line?.textContent).toBe("$113.9M")
  })
})
