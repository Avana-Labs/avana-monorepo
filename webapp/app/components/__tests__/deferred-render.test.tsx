import { act, cleanup, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { DeferredRender } from "../deferred-render"

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it("delays the child until the section enters the viewport and mounts it once", () => {
  let observerCallback!: IntersectionObserverCallback
  const observe = vi.fn()
  const disconnect = vi.fn()
  const observer = { observe, disconnect } as unknown as IntersectionObserver
  const Child = vi.fn(() => <div>Analytics</div>)
  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback: IntersectionObserverCallback, options: IntersectionObserverInit) {
      observerCallback = callback
      expect(options.rootMargin).toBe("200px 0px")
    }
    observe = observe
    disconnect = disconnect
  })
  render(<DeferredRender fallback={<div>Loading</div>}><Child /></DeferredRender>)

  expect(observe).toHaveBeenCalledTimes(1)
  expect(screen.getByText("Loading")).toBeInTheDocument()
  act(() => observerCallback([{ isIntersecting: false } as IntersectionObserverEntry], observer))
  expect(Child).not.toHaveBeenCalled()
  act(() => observerCallback([{ isIntersecting: true } as IntersectionObserverEntry], observer))
  expect(screen.getByText("Analytics")).toBeInTheDocument()
  act(() => observerCallback([{ isIntersecting: false } as IntersectionObserverEntry], observer))
  expect(Child).toHaveBeenCalledTimes(1)
  expect(disconnect).toHaveBeenCalled()
})

it("shows its content when the browser cannot observe intersections", () => {
  vi.stubGlobal("IntersectionObserver", undefined)
  render(<DeferredRender fallback={<div>Loading</div>}><div>Analytics</div></DeferredRender>)
  expect(screen.getByText("Analytics")).toBeInTheDocument()
})
