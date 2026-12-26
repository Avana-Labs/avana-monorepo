import { renderHook } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { useSteadyOrder } from "../use-steady-order"

type Row = { id: string; apy: number }
const byApy = (a: Row, b: Row) => b.apy - a.apy
const idOf = (row: Row) => row.id
const ids = (rows: Row[]) => rows.map((row) => row.id)

describe("useSteadyOrder", () => {
  it("keeps the first order when figures change under the same sort", () => {
    const first = [
      { id: "a", apy: 3 },
      { id: "b", apy: 2 },
      { id: "c", apy: 1 },
    ]
    const { result, rerender } = renderHook(({ rows }) => useSteadyOrder(rows, idOf, "apy:desc", byApy), {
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
})
