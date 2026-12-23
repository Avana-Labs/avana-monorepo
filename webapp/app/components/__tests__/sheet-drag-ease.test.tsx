import { act, cleanup, render } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useSheetDrag } from "@/components/ui/sheet-drag"

// The phone sheets' one motion (Josue, 23 Dec: "come up nicely"): a framed sheet eases to its content's new height
// when a view inside it changes, instead of jumping. jsdom has no layout, so the sheet's height and the content
// observer are stood in for here.

let natural = 0
const observers: { callback: ResizeObserverCallback; targets: Element[] }[] = []

class FakeResizeObserver {
  entry: { callback: ResizeObserverCallback; targets: Element[] }
  constructor(callback: ResizeObserverCallback) {
    this.entry = { callback, targets: [] }
    observers.push(this.entry)
  }
  observe(target: Element) {
    this.entry.targets.push(target)
  }
  unobserve() {}
  disconnect() {
    this.entry.targets = []
  }
}

const fire = () => {
  for (const entry of observers) if (entry.targets.length) entry.callback([], entry as unknown as ResizeObserver)
}

function Sheet({ view }: { view: string }) {
  const sheet = useSheetDrag(() => {}, { restMax: "85dvh" })
  return (
    // An inline ref callback, as header-panel.tsx passes: React hands the node back (null, then the node) every render.
    <div
      data-testid="sheet"
      ref={(node) => {
        sheet.sheetRef.current = node
      }}
      style={sheet.style}
    >
      <div className="app-sheet-body">
        <div>{view}</div>
      </div>
    </div>
  )
}

describe("sheet content height", () => {
  const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight")
  const width = window.innerWidth

  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal("ResizeObserver", FakeResizeObserver)
    observers.length = 0
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 375 })
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
      configurable: true,
      get(this: HTMLElement) {
        const held = this.style.getPropertyValue("--app-sheet-height")
        return held ? Number.parseFloat(held) : natural
      },
    })
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.unstubAllGlobals()
    Object.defineProperty(window, "innerWidth", { configurable: true, value: width })
    if (original) Object.defineProperty(HTMLElement.prototype, "offsetHeight", original)
  })

  it("holds the old height for a frame, eases to the new one, then sizes to its content again", () => {
    natural = 600
    const view = render(<Sheet view="root" />)
    const sheet = view.getByTestId("sheet")
    act(() => fire())
    expect(sheet.style.getPropertyValue("--app-sheet-height")).toBe("")

    const set = vi.spyOn(sheet.style, "setProperty")
    natural = 240
    view.rerender(<Sheet view="theme" />)
    act(() => fire())
    // From the old 600px to the new 240px, so the `height` transition runs between them.
    expect(set.mock.calls.filter(([name]) => name === "--app-sheet-height").map(([, value]) => value)).toEqual(["600px", "240px"])
    expect(sheet.style.getPropertyValue("--app-sheet-height")).toBe("240px")

    act(() => vi.advanceTimersByTime(400))
    expect(sheet.style.getPropertyValue("--app-sheet-height")).toBe("")
  })

  it("keeps one content observer across renders, and lets go once the sheet is gone", async () => {
    natural = 300
    const view = render(<Sheet view="root" />)
    view.rerender(<Sheet view="language" />)
    view.rerender(<Sheet view="root" />)
    await act(async () => {
      await Promise.resolve()
    })
    expect(observers.filter((entry) => entry.targets.length > 0)).toHaveLength(1)
    view.unmount()
    await act(async () => {
      await Promise.resolve()
    })
    expect(observers.filter((entry) => entry.targets.length > 0)).toHaveLength(0)
  })

  it("does not ease on a desktop width, where the sheet is a centred pop-up", () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1280 })
    natural = 600
    const view = render(<Sheet view="root" />)
    const sheet = view.getByTestId("sheet")
    act(() => fire())
    natural = 240
    view.rerender(<Sheet view="theme" />)
    act(() => fire())
    expect(sheet.style.getPropertyValue("--app-sheet-height")).toBe("")
  })
})
