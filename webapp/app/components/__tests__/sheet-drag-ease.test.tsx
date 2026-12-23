import { act, cleanup, render } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useSheetDrag } from "@/components/ui/sheet-drag"

// The phone sheets' one motion (Josue, 23 Dec: "come up nicely"): a framed sheet eases to its content's new height
// when the visitor changes the view inside it, instead of jumping. Nothing else eases it (Josue, 23 Dec: the "⋯"
// sheet slid up partway, paused, then grew when its notifications arrived): not the opening, not content arriving on
// its own, not the close. jsdom has no layout, so the sheet's height and the content observer are stood in for here.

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

function Sheet({ view, content = view }: { view: string; content?: string }) {
  const sheet = useSheetDrag(() => {}, { restMax: "85dvh", view })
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
        <div>{content}</div>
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

  it("never eases content that arrives on its own: the opening's first content and data landing later", () => {
    natural = 315
    const view = render(<Sheet view="root" content="rows" />)
    const sheet = view.getByTestId("sheet")
    const set = vi.spyOn(sheet.style, "setProperty")
    act(() => fire())
    natural = 690
    view.rerender(<Sheet view="root" content="rows and notifications" />)
    act(() => fire())
    expect(set.mock.calls.filter(([name]) => name === "--app-sheet-height")).toEqual([])
    expect(sheet.style.getPropertyValue("--app-sheet-height")).toBe("")
  })

  it("stops easing once the view change has settled: later content arriving on its own jumps to its size", () => {
    natural = 600
    const view = render(<Sheet view="root" />)
    const sheet = view.getByTestId("sheet")
    act(() => fire())
    natural = 240
    view.rerender(<Sheet view="theme" />)
    act(() => fire())
    act(() => vi.advanceTimersByTime(1000))
    const set = vi.spyOn(sheet.style, "setProperty")
    natural = 300
    view.rerender(<Sheet view="theme" content="theme, more" />)
    act(() => fire())
    expect(set.mock.calls.filter(([name]) => name === "--app-sheet-height")).toEqual([])
  })

  it("holds its height while it closes, and lets go if it opens again before it is gone", async () => {
    natural = 500
    const view = render(<Sheet view="root" />)
    const sheet = view.getByTestId("sheet")
    sheet.getBoundingClientRect = () => ({ height: 500 }) as DOMRect
    sheet.setAttribute("data-state", "open")
    await act(async () => {
      sheet.setAttribute("data-state", "closed")
      await Promise.resolve()
    })
    expect(sheet.style.getPropertyValue("--app-sheet-height")).toBe("500px")
    expect(sheet.style.getPropertyValue("--app-sheet-max")).toBe("500px")
    // Content changing on the way down never resizes it, and is never eased.
    natural = 200
    act(() => fire())
    expect(sheet.style.getPropertyValue("--app-sheet-height")).toBe("500px")
    await act(async () => {
      sheet.setAttribute("data-state", "open")
      await Promise.resolve()
    })
    expect(sheet.style.getPropertyValue("--app-sheet-height")).toBe("")
    // Its own rest cap is back, and stays through the next render.
    expect(sheet.style.getPropertyValue("--app-sheet-max")).toBe("85dvh")
    view.rerender(<Sheet view="root" />)
    expect(sheet.style.getPropertyValue("--app-sheet-max")).toBe("85dvh")
  })

  it("marks the slide-in done, so a drag's release never replays it", () => {
    natural = 400
    const view = render(<Sheet view="root" />)
    const sheet = view.getByTestId("sheet")
    sheet.setAttribute("data-state", "open")
    expect(sheet.hasAttribute("data-sheet-entered")).toBe(false)
    act(() => {
      sheet.dispatchEvent(new Event("animationend", { bubbles: true }))
    })
    expect(sheet.hasAttribute("data-sheet-entered")).toBe(true)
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
