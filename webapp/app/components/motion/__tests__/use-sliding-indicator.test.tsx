import { act, cleanup, render } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { useSlidingIndicator } from "../use-sliding-indicator"

/** The indicator's first position is read in its ResizeObserver's first callback, never while the page hydrates. */

type Callback = () => void
let observers: Callback[] = []

class RecordingResizeObserver {
  constructor(private readonly callback: Callback) {
    observers.push(callback)
  }
  observe() {}
  unobserve() {}
  disconnect() {
    observers = observers.filter((callback) => callback !== this.callback)
  }
}

afterEach(() => {
  cleanup()
  observers = []
  vi.unstubAllGlobals()
})

function Tabs({ active }: { active: string }) {
  const pill = useSlidingIndicator<HTMLDivElement>(active)
  return (
    <div ref={pill.containerRef} data-testid="tabs" data-ready={pill.ready ? "yes" : "no"}>
      {["a", "b"].map((key) => (
        <button key={key} type="button" aria-selected={key === active}>
          {key}
        </button>
      ))}
      <span data-testid="pill" style={pill.style} />
    </div>
  )
}

function readsOfOffsetLeft() {
  const reads = { count: 0 }
  vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockImplementation(() => {
    reads.count += 1
    return 24
  })
  return reads
}

describe("useSlidingIndicator", () => {
  it("places the pill from the observer's first callback, not during the mount", () => {
    vi.stubGlobal("ResizeObserver", RecordingResizeObserver)
    const reads = readsOfOffsetLeft()
    const view = render(<Tabs active="a" />)
    expect(reads.count).toBe(0)
    expect(view.getByTestId("tabs").dataset.ready).toBe("no")
    act(() => observers.forEach((callback) => callback()))
    expect(reads.count).toBeGreaterThan(0)
    expect(view.getByTestId("tabs").dataset.ready).toBe("yes")
    expect(view.getByTestId("pill").style.transform).toBe("translate(24px, 0px)")
    vi.restoreAllMocks()
  })

  it("follows a new tab at once after the first placement", () => {
    vi.stubGlobal("ResizeObserver", RecordingResizeObserver)
    const reads = readsOfOffsetLeft()
    const view = render(<Tabs active="a" />)
    act(() => observers.forEach((callback) => callback()))
    const before = reads.count
    view.rerender(<Tabs active="b" />)
    expect(reads.count).toBeGreaterThan(before)
    vi.restoreAllMocks()
  })

  it("measures during the mount where there is no ResizeObserver", () => {
    vi.stubGlobal("ResizeObserver", undefined)
    const view = render(<Tabs active="a" />)
    expect(view.getByTestId("tabs").dataset.ready).toBe("yes")
  })
})
