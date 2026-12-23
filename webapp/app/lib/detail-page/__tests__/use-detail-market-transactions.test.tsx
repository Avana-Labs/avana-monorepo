import { act, renderHook, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

type Row = { id: string; at: string; kind: string; amountLabel: string; txHashShort: string }

const row = (index: number): Row => ({
  id: `log-${index}`,
  at: new Date(Date.UTC(2026, 11, 23) - index * 3_600_000).toISOString(),
  kind: index < 25 ? "borrow" : "supply",
  amountLabel: "$1",
  txHashShort: `0x${index}`,
})

const firstPage = Array.from({ length: 25 }, (_, index) => row(index))
let shownFirstPage: Row[] | undefined = firstPage
vi.mock("@/app/lib/convex/use-fast-query", () => ({ useFastQuery: () => shownFirstPage }))

const query = vi.fn()
vi.mock("convex/react", () => ({ useConvex: () => ({ query }) }))

import { useDetailMarketTransactions } from "@/app/lib/detail-page/use-detail-market-transactions"

const NO_ROWS: never[] = []
const map = (convexRow: Row) => ({ ...convexRow })
const render = () =>
  renderHook(() => useDetailMarketTransactions({ scope: "lend", slug: "ethereum-gho", seedRows: NO_ROWS, sessionRows: NO_ROWS, mapConvexRow: map }))

afterEach(() => {
  query.mockReset()
  shownFirstPage = firstPage
})

describe("useDetailMarketTransactions (B7)", () => {
  it("reads the rows under the first page with Show more, page after page, until the market's end", async () => {
    query
      .mockResolvedValueOnce({ rows: Array.from({ length: 25 }, (_, index) => row(25 + index)), next: "log-49" })
      .mockResolvedValueOnce({ rows: [row(50), row(51)], next: null })
    const { result } = render()
    expect(result.current.rows).toHaveLength(25)
    expect(result.current.hasMore).toBe(true)

    act(() => result.current.showMore())
    expect(query).toHaveBeenLastCalledWith(expect.anything(), { scope: "lend", slug: "ethereum-gho", after: "log-24", limit: 25 })
    await waitFor(() => expect(result.current.rows).toHaveLength(50))
    // A deposit under the 25 borrows is listed.
    expect(result.current.rows.some((r) => r.kind === "supply")).toBe(true)
    expect(result.current.hasMore).toBe(true)

    act(() => result.current.showMore())
    expect(query).toHaveBeenLastCalledWith(expect.anything(), { scope: "lend", slug: "ethereum-gho", after: "log-49", limit: 25 })
    await waitFor(() => expect(result.current.rows).toHaveLength(52))
    expect(result.current.hasMore).toBe(false)
    expect(new Set(result.current.rows.map((r) => r.id)).size).toBe(52)
  })

  it("keeps a row the live first page drops after a press, and reads on past pages that list nothing", async () => {
    query.mockResolvedValueOnce({ rows: [], next: "log-40" }).mockResolvedValueOnce({ rows: [row(41)], next: null })
    const { result, rerender } = render()
    act(() => result.current.showMore())
    await waitFor(() => expect(result.current.rows.map((r) => r.id)).toContain("log-41"))
    expect(query).toHaveBeenCalledTimes(2)
    // A new row arrives on top: the old 25th row leaves the live page but stays listed.
    shownFirstPage = [{ ...row(0), id: "log-new", at: new Date(Date.UTC(2026, 11, 24)).toISOString() }, ...firstPage.slice(0, 24)]
    rerender()
    expect(result.current.rows.map((r) => r.id)).toEqual(expect.arrayContaining(["log-new", "log-24", "log-41"]))
  })

  it("offers no Show more on a first page that is not full", () => {
    shownFirstPage = firstPage.slice(0, 7)
    const { result } = render()
    expect(result.current.hasMore).toBe(false)
  })
})
