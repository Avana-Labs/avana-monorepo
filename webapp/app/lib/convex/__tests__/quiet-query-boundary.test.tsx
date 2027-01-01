import { act, cleanup, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { QuietQueryBoundary } from "../quiet-query-boundary"

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it("keeps the page up when a read fails, then reads again", () => {
  vi.useFakeTimers()
  vi.spyOn(console, "error").mockImplementation(() => {})
  let fail = true
  let reads = 0
  function Reader() {
    reads += 1
    if (fail) throw new Error("[CONVEX Q(deployments:routers)] Server Error")
    return <span>read</span>
  }
  render(
    <main>
      <p>page</p>
      <QuietQueryBoundary retryMs={1000}>
        <Reader />
      </QuietQueryBoundary>
    </main>,
  )
  expect(screen.getByText("page")).toBeTruthy()
  expect(screen.queryByText("read")).toBeNull()
  const before = reads
  fail = false
  act(() => {
    vi.advanceTimersByTime(1000)
  })
  expect(reads).toBeGreaterThan(before)
  expect(screen.getByText("read")).toBeTruthy()
  expect(screen.getByText("page")).toBeTruthy()
})
