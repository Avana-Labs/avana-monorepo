import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { numberedPagerItems, TablePager } from "@/app/components/table-pager"

vi.mock("@/app/lib/i18n/use-translation", () => ({
  useTranslation: () => ({ t: (key: string) => key, language: "EN" }),
}))

afterEach(cleanup)

// Josue (2 Dec 2026), P13: the numbered form is Portfolio 2's Activity rail only; every other pager stays as it was.
describe("TablePager forms", () => {
  it("keeps the default form: previous, the current page, next, and no range", () => {
    render(<TablePager page={1} pageCount={4} onPageChange={() => {}} label="Transactions pagination" />)
    expect(screen.getByLabelText("Previous page")).toBeInTheDocument()
    expect(screen.getByLabelText("Next page")).toBeInTheDocument()
    expect(screen.getByText("2")).toHaveAttribute("aria-current", "page")
    expect(screen.queryByText("1")).toBeNull()
    expect(screen.queryByTestId("table-pager-range")).toBeNull()
  })

  it("renders the numbered form: the range, then every page between the arrows", () => {
    const onPageChange = vi.fn()
    render(
      <TablePager
        variant="numbered"
        page={0}
        pageCount={4}
        onPageChange={onPageChange}
        label="Activity pages"
        rangeLabel="1–6 of 24"
      />,
    )
    expect(screen.getByTestId("table-pager-range")).toHaveTextContent("1–6 of 24")
    expect(screen.getByRole("button", { name: "1" })).toHaveAttribute("aria-current", "page")
    expect(screen.getByRole("button", { name: "4" })).not.toHaveAttribute("aria-current")
    expect(screen.getByLabelText("Previous page")).toBeDisabled()
    fireEvent.click(screen.getByRole("button", { name: "3" }))
    expect(onPageChange).toHaveBeenCalledWith(2)
    fireEvent.click(screen.getByLabelText("Next page"))
    expect(onPageChange).toHaveBeenCalledWith(1)
  })

  it("shows the numbered form's range alone for a single page", () => {
    render(
      <TablePager variant="numbered" page={0} pageCount={1} onPageChange={() => {}} label="Activity pages" rangeLabel="1–3 of 3" />,
    )
    expect(screen.getByTestId("table-pager-range")).toHaveTextContent("1–3 of 3")
    expect(screen.queryByRole("button")).toBeNull()
  })

  it("folds the middle pages of a long feed and keeps the row's width as the reader steps", () => {
    expect(numberedPagerItems(0, 4)).toEqual([0, 1, 2, 3])
    expect(numberedPagerItems(0, 20)).toEqual([0, 1, 2, 3, 4, "gap", 19])
    expect(numberedPagerItems(9, 20)).toEqual([0, "gap", 8, 9, 10, "gap", 19])
    expect(numberedPagerItems(19, 20)).toEqual([0, "gap", 15, 16, 17, 18, 19])
  })
})
