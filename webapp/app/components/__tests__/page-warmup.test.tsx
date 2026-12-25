import { cleanup, fireEvent, render } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

const prefetch = vi.hoisted(() => vi.fn())
const network = vi.hoisted(() => ({ fast: true }))
const warmCode = vi.hoisted(() => vi.fn())
const router = vi.hoisted(() => ({ prefetch }))
vi.mock("next/navigation", () => ({ usePathname: () => "/borrow", useRouter: () => router }))
vi.mock("@/app/components/deferred-render", () => ({ whenPageIdle: (run: () => void) => (run(), () => undefined) }))
vi.mock("@/app/lib/performance/speculative-loading", () => ({ canLoadSpeculatively: () => network.fast }))
vi.mock("../warm-code", () => ({ warmCode }))

import { PageWarmup, WARM_FOR_MS, WARM_PAGES } from "../page-warmup"

const others = WARM_PAGES.filter((href) => href !== "/borrow")

beforeEach(() => {
  vi.useFakeTimers()
  prefetch.mockReset()
  network.fast = true
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it("fetches every main page but the open one, whole, once", () => {
  render(<PageWarmup />)
  expect(prefetch.mock.calls.map(([href, options]) => [href, options.kind])).toEqual(others.map((href) => [href, "full"]))
  vi.advanceTimersByTime(60_000)
  fireEvent.pointerMove(window)
  expect(prefetch).toHaveBeenCalledTimes(others.length)
})

it("fetches again once they are too old, and only when the person does something", () => {
  render(<PageWarmup />)
  vi.advanceTimersByTime(WARM_FOR_MS + 1)
  expect(prefetch).toHaveBeenCalledTimes(others.length)
  fireEvent.pointerMove(window)
  expect(prefetch).toHaveBeenCalledTimes(others.length + WARM_PAGES.length)
})

it("fetches a page again after a network switch dropped it", () => {
  render(<PageWarmup />)
  prefetch.mock.calls[0]![1].onInvalidate()
  vi.advanceTimersByTime(2_000)
  fireEvent.keyDown(window, { key: "a" })
  expect(prefetch).toHaveBeenCalledTimes(others.length + 1)
})

it("leaves a slow or metered connection to the page the person opened", () => {
  network.fast = false
  render(<PageWarmup />)
  fireEvent.pointerMove(window)
  expect(prefetch).not.toHaveBeenCalled()
  expect(warmCode).not.toHaveBeenCalled()
})

it("loads the late parts one after another, once, and one that fails stops nothing", async () => {
  vi.useRealTimers()
  const { warmCode: warm } = await vi.importActual<typeof import("../warm-code")>("../warm-code")
  const order: string[] = []
  const part = (name: string, fails = false) => async () => {
    order.push(`${name} starts`)
    await Promise.resolve()
    order.push(`${name} ends`)
    if (fails) throw new Error("offline")
  }
  await warm([part("a", true), part("b")])
  await warm([part("c")])
  expect(order).toEqual(["a starts", "a ends", "b starts", "b ends"])
})

it("has the code of every page it fetches ahead to run", async () => {
  const { PAGE_CODE } = await vi.importActual<typeof import("../warm-code")>("../warm-code")
  for (const href of WARM_PAGES) expect(PAGE_CODE[href], href).toBeTypeOf("function")
})
