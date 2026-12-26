import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { TOUCH_HOLD_MS, usePointerHold, useSteadyOrder } from "../use-steady-order"

type Row = { id: string; apy: number }
const byApy = (a: Row, b: Row) => b.apy - a.apy
const idOf = (row: Row) => row.id
const ids = (rows: Row[]) => rows.map((row) => row.id)

describe("useSteadyOrder", () => {
  it("keeps the order while held when figures change under the same sort", () => {
    const first = [
      { id: "a", apy: 3 },
      { id: "b", apy: 2 },
      { id: "c", apy: 1 },
    ]
    const { result, rerender } = renderHook(({ rows }) => useSteadyOrder(rows, idOf, "apy:desc", byApy, true), {
      initialProps: { rows: first },
    })
    expect(ids(result.current)).toEqual(["a", "b", "c"])

    const loaded = [
      { id: "a", apy: 1 },
      { id: "b", apy: 2 },
      { id: "c", apy: 9 },
    ]
    rerender({ rows: loaded })
    expect(ids(result.current)).toEqual(["a", "b", "c"])
    // The rows carry the new figures.
    expect(result.current.map((row) => row.apy)).toEqual([1, 2, 9])
  })

  it("sorts again when the user picks another sort", () => {
    const rows = [
      { id: "a", apy: 1 },
      { id: "b", apy: 3 },
    ]
    const { result, rerender } = renderHook(({ key }) => useSteadyOrder(rows, idOf, key, byApy), {
      initialProps: { key: "asset:asc" },
    })
    rerender({ key: "apy:desc" })
    expect(ids(result.current)).toEqual(["b", "a"])
  })

  it("sorts again when a row is added or removed", () => {
    const { result, rerender } = renderHook(({ rows }) => useSteadyOrder(rows, idOf, "apy:desc", byApy), {
      initialProps: { rows: [{ id: "a", apy: 1 }] as Row[] },
    })
    rerender({
      rows: [
        { id: "a", apy: 1 },
        { id: "b", apy: 5 },
      ],
    })
    expect(ids(result.current)).toEqual(["b", "a"])
  })

  it("sorts the loaded figures once the pointer leaves the rows", () => {
    const loading = [
      { id: "a", apy: 0 },
      { id: "b", apy: 0 },
      { id: "c", apy: 0 },
    ]
    const loaded = [
      { id: "a", apy: 1 },
      { id: "b", apy: 2 },
      { id: "c", apy: 9 },
    ]
    function Rows({ rows }: { rows: Row[] }) {
      const { held, hold } = usePointerHold()
      const sorted = useSteadyOrder(rows, idOf, "apy:desc", byApy, held)
      return <ul data-testid="rows" {...hold}>{sorted.map((row) => <li key={row.id}>{row.id}</li>)}</ul>
    }
    const order = () => [...screen.getByTestId("rows").children].map((li) => li.textContent)
    const { rerender } = render(<Rows rows={loading} />)
    act(() => {
      fireEvent.pointerEnter(screen.getByTestId("rows"))
    })
    rerender(<Rows rows={loaded} />)
    expect(order()).toEqual(["a", "b", "c"])
    act(() => {
      fireEvent.pointerLeave(screen.getByTestId("rows"))
    })
    expect(order()).toEqual(["c", "b", "a"])
  })

  it("on a touch screen keeps the order after the finger lifts, until the page has stopped scrolling a moment", () => {
    cleanup()
    vi.useFakeTimers()
    try {
      const loaded = [
        { id: "a", apy: 1 },
        { id: "b", apy: 2 },
        { id: "c", apy: 9 },
      ]
      function Rows({ rows }: { rows: Row[] }) {
        const { held, hold } = usePointerHold()
        const sorted = useSteadyOrder(rows, idOf, "apy:desc", byApy, held)
        return <ul data-testid="rows" {...hold}>{sorted.map((row) => <li key={row.id}>{row.id}</li>)}</ul>
      }
      const order = () => [...screen.getByTestId("rows").children].map((li) => li.textContent)
      const { rerender } = render(<Rows rows={loaded.map((row) => ({ ...row, apy: 0 }))} />)
      act(() => void fireEvent.pointerEnter(screen.getByTestId("rows"), { pointerType: "touch" }))
      act(() => void fireEvent.pointerLeave(screen.getByTestId("rows"), { pointerType: "touch" }))
      rerender(<Rows rows={loaded} />)
      expect(order()).toEqual(["a", "b", "c"])
      // The page still scrolls under the lifted finger: the rows stay put.
      act(() => void vi.advanceTimersByTime(TOUCH_HOLD_MS - 100))
      act(() => void fireEvent.scroll(window))
      act(() => void vi.advanceTimersByTime(TOUCH_HOLD_MS - 100))
      expect(order()).toEqual(["a", "b", "c"])
      act(() => void vi.advanceTimersByTime(200))
      expect(order()).toEqual(["c", "b", "a"])
    } finally {
      vi.useRealTimers()
    }
  })

  it("sorts new figures at once when nothing holds the rows", () => {
    const { result, rerender } = renderHook(({ rows }) => useSteadyOrder(rows, idOf, "apy:desc", byApy), {
      initialProps: { rows: [{ id: "a", apy: 0 }, { id: "b", apy: 0 }] as Row[] },
    })
    rerender({ rows: [{ id: "a", apy: 1 }, { id: "b", apy: 5 }] })
    expect(ids(result.current)).toEqual(["b", "a"])
  })
})
