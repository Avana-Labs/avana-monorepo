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

/** An IntersectionObserver whose section never nears the viewport (a page nobody scrolls). */
function stubFarObserver() {
  vi.stubGlobal("IntersectionObserver", class {
    observe = vi.fn()
    disconnect = vi.fn()
  })
}

it("mounts once the page is idle when asked to, though the section never nears the viewport", () => {
  stubFarObserver()
  let idle: (() => void) | undefined
  const requestIdleCallback = vi.fn((callback: () => void, options?: IdleRequestOptions) => {
    idle = callback
    expect(options?.timeout).toBe(1000)
    return 7
  })
  vi.stubGlobal("requestIdleCallback", requestIdleCallback)
  vi.stubGlobal("cancelIdleCallback", vi.fn())
  render(<DeferredRender fallback={<div>Loading</div>} idleTimeoutMs={1000}><div>Analytics</div></DeferredRender>)

  expect(screen.getByText("Loading")).toBeInTheDocument()
  expect(requestIdleCallback).toHaveBeenCalledTimes(1)
  act(() => idle?.())
  expect(screen.getByText("Analytics")).toBeInTheDocument()
})

it("waits for the page's load event before it waits for idle time", () => {
  stubFarObserver()
  const requestIdleCallback = vi.fn((callback: () => void) => {
    callback()
    return 1
  })
  vi.stubGlobal("requestIdleCallback", requestIdleCallback)
  vi.stubGlobal("cancelIdleCallback", vi.fn())
  const readyState = vi.spyOn(document, "readyState", "get").mockReturnValue("interactive")
  try {
    render(<DeferredRender fallback={<div>Loading</div>} idleTimeoutMs={1000}><div>Analytics</div></DeferredRender>)
    expect(requestIdleCallback).not.toHaveBeenCalled()
    expect(screen.getByText("Loading")).toBeInTheDocument()
    act(() => {
      window.dispatchEvent(new Event("load"))
    })
    expect(screen.getByText("Analytics")).toBeInTheDocument()
  } finally {
    readyState.mockRestore()
  }
})

it("uses a timer where the browser has no requestIdleCallback (Safari)", () => {
  vi.useFakeTimers()
  try {
    stubFarObserver()
    vi.stubGlobal("requestIdleCallback", undefined)
    render(<DeferredRender fallback={<div>Loading</div>} idleTimeoutMs={1000}><div>Analytics</div></DeferredRender>)
    act(() => vi.advanceTimersByTime(999))
    expect(screen.getByText("Loading")).toBeInTheDocument()
    act(() => vi.advanceTimersByTime(1))
    expect(screen.getByText("Analytics")).toBeInTheDocument()
  } finally {
    vi.useRealTimers()
  }
})

it("keeps waiting for the viewport alone without an idle timeout, and cancels the idle wait once it mounts", () => {
  let observerCallback!: IntersectionObserverCallback
  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback: IntersectionObserverCallback) {
      observerCallback = callback
    }
    observe = vi.fn()
    disconnect = vi.fn()
  })
  const requestIdleCallback = vi.fn(() => 3)
  const cancelIdleCallback = vi.fn()
  vi.stubGlobal("requestIdleCallback", requestIdleCallback)
  vi.stubGlobal("cancelIdleCallback", cancelIdleCallback)

  const first = render(<DeferredRender fallback={<div>Loading</div>}><div>Analytics</div></DeferredRender>)
  expect(requestIdleCallback).not.toHaveBeenCalled()
  first.unmount()

  render(<DeferredRender fallback={<div>Loading</div>} idleTimeoutMs={1000}><div>Analytics</div></DeferredRender>)
  expect(requestIdleCallback).toHaveBeenCalledTimes(1)
  act(() => observerCallback([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver))
  expect(screen.getByText("Analytics")).toBeInTheDocument()
  expect(cancelIdleCallback).toHaveBeenCalledWith(3)
})
