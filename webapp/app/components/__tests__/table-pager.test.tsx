import { render, renderHook, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { TablePager, useTablePagination } from "@/app/components/table-pager"

vi.mock("@/app/lib/i18n/use-translation", () => ({
  useTranslation: () => ({ t: (key: string) => key, language: "EN" }),
}))

describe("useTablePagination", () => {
  it("slices 10 items per page and reports page count", () => {
    const items = Array.from({ length: 23 }, (_, i) => i)
    const { result } = renderHook(() => useTablePagination(items))
    expect(result.current.pageCount).toBe(3)
    expect(result.current.pageItems).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
    expect(result.current.pageStart).toBe(0)
  })

  it("clamps the page when the list shrinks below the current page", () => {
    let items = Array.from({ length: 25 }, (_, i) => i)
    const { result, rerender } = renderHook(() => useTablePagination(items))
    result.current.setPage(2) // last page of 25
    rerender()
    expect(result.current.page).toBe(2)
    items = Array.from({ length: 5 }, (_, i) => i) // now a single page
    rerender()
    expect(result.current.page).toBe(0)
    expect(result.current.pageItems).toHaveLength(5)
  })
})

describe("TablePager", () => {
  it("reads the page alone by default", () => {
    render(<TablePager page={0} pageCount={4} onPageChange={() => undefined} label="Pages" />)
    expect(screen.getByText("1")).toHaveAttribute("aria-current", "page")
  })

  it("reads the page of the total with showTotal", () => {
    render(<TablePager page={1} pageCount={4} onPageChange={() => undefined} label="Pages" showTotal />)
    expect(screen.getByText("2 of 4")).toHaveAttribute("aria-current", "page")
  })
})
