import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { RAIL_FADE_CLASS, RAIL_FADE_PX, railFade, revealChip, useRailFade } from "@/app/lib/ui/use-rail-fade"

/** Gives an element the scroll box a laid-out rail would have (jsdom lays nothing out). */
function setScrollBox(element: HTMLElement, box: { scrollWidth: number; clientWidth: number; scrollLeft: number }) {
  for (const [name, value] of Object.entries(box)) {
    Object.defineProperty(element, name, { configurable: true, get: () => value })
  }
}

function setRect(element: HTMLElement, left: number, right: number) {
  element.getBoundingClientRect = () =>
    ({ left, right, top: 0, bottom: 36, width: right - left, height: 36, x: left, y: 0, toJSON: () => ({}) }) as DOMRect
}

// M2 (3 Dec 2026): the filter pills and the Loop tabs ran off a phone's edge ("Assets", "Smart Loop") as if cut.
describe("rail edge fade", () => {
  it("fades the edges that have more chips past them, and none when every chip fits", () => {
    const rail = document.createElement("div")
    setScrollBox(rail, { scrollWidth: 500, clientWidth: 366, scrollLeft: 0 })
    expect(railFade(rail)).toBe("right")
    setScrollBox(rail, { scrollWidth: 500, clientWidth: 366, scrollLeft: 60 })
    expect(railFade(rail)).toBe("both")
    setScrollBox(rail, { scrollWidth: 500, clientWidth: 366, scrollLeft: 134 })
    expect(railFade(rail)).toBe("left")
    setScrollBox(rail, { scrollWidth: 366, clientWidth: 366, scrollLeft: 0 })
    expect(railFade(rail)).toBe("none")
  })

  it("reads a right-to-left rail from its right edge, where it starts", () => {
    const rail = document.createElement("div")
    rail.style.direction = "rtl"
    document.body.append(rail)
    setScrollBox(rail, { scrollWidth: 500, clientWidth: 366, scrollLeft: 0 })
    expect(railFade(rail)).toBe("left")
    setScrollBox(rail, { scrollWidth: 500, clientWidth: 366, scrollLeft: -134 })
    expect(railFade(rail)).toBe("right")
    setScrollBox(rail, { scrollWidth: 500, clientWidth: 366, scrollLeft: -60 })
    expect(railFade(rail)).toBe("both")
    rail.remove()
  })

  it("masks only the faded edges, below the breakpoint the rail scrolls under", () => {
    for (const [scope, classes] of Object.entries(RAIL_FADE_CLASS)) {
      const names = classes.split(" ")
      expect(names).toHaveLength(3)
      for (const name of names) expect(name.startsWith(`max-${scope}:data-[fade=`)).toBe(true)
      expect(classes).toContain(`data-[fade=left]:[mask-image:linear-gradient(to_right,transparent,black_${RAIL_FADE_PX}px)]`)
      expect(classes).toContain(`data-[fade=right]:[mask-image:linear-gradient(to_left,transparent,black_${RAIL_FADE_PX}px)]`)
    }
  })

  it("scrolls a chip under a fade just clear of it, and leaves a visible chip alone", () => {
    const rail = document.createElement("div")
    const chip = document.createElement("button")
    rail.append(chip)
    setScrollBox(rail, { scrollWidth: 500, clientWidth: 366, scrollLeft: 0 })
    setRect(rail, 0, 366)
    const scrollBy = vi.fn()
    rail.scrollBy = scrollBy as unknown as typeof rail.scrollBy

    setRect(chip, 300, 400)
    revealChip(rail, chip)
    expect(scrollBy).toHaveBeenLastCalledWith({ left: 400 - (366 - RAIL_FADE_PX), behavior: "smooth" })
    setRect(chip, 10, 60)
    revealChip(rail, chip, "auto")
    expect(scrollBy).toHaveBeenLastCalledWith({ left: 10 - RAIL_FADE_PX, behavior: "auto" })
    scrollBy.mockClear()
    setRect(chip, 100, 200)
    revealChip(rail, chip)
    expect(scrollBy).not.toHaveBeenCalled()
  })
})

describe("useRailFade", () => {
  const box = { scrollWidth: 500, clientWidth: 366, scrollLeft: 0 }
  const chips: Record<string, [number, number]> = { a: [40, 100], b: [108, 220], c: [300, 420] }
  const scrollBy = vi.fn()

  beforeEach(() => {
    box.scrollLeft = 0
    box.scrollWidth = 500
    scrollBy.mockClear()
    vi.spyOn(Element.prototype, "scrollWidth", "get").mockImplementation(function (this: Element) {
      return this.getAttribute("data-testid") === "rail" ? box.scrollWidth : 0
    })
    vi.spyOn(Element.prototype, "clientWidth", "get").mockImplementation(function (this: Element) {
      return this.getAttribute("data-testid") === "rail" ? box.clientWidth : 0
    })
    vi.spyOn(Element.prototype, "scrollLeft", "get").mockImplementation(function (this: Element) {
      return this.getAttribute("data-testid") === "rail" ? box.scrollLeft : 0
    })
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const [left, right] = this.getAttribute("data-testid") === "rail" ? [0, 366] : (chips[this.textContent ?? ""] ?? [0, 0])
      return { left, right, top: 0, bottom: 36, width: right - left, height: 36, x: left, y: 0, toJSON: () => ({}) } as DOMRect
    })
    Object.defineProperty(HTMLElement.prototype, "scrollBy", { configurable: true, writable: true, value: scrollBy })
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  function Rail({ active }: { active: string }) {
    const { ref, fade } = useRailFade<HTMLDivElement>({ activeKey: active, activeSelector: '[aria-selected="true"]' })
    return (
      <div ref={ref} data-fade={fade} data-testid="rail" role="tablist">
        {Object.keys(chips).map((id) => (
          <button key={id} type="button" role="tab" aria-selected={id === active}>
            {id}
          </button>
        ))}
      </div>
    )
  }

  it("follows the scroll position", () => {
    render(<Rail active="a" />)
    const rail = screen.getByTestId("rail")
    expect(rail).toHaveAttribute("data-fade", "right")
    box.scrollLeft = 134
    fireEvent.scroll(rail)
    expect(rail).toHaveAttribute("data-fade", "left")
    box.scrollLeft = 60
    fireEvent.scroll(rail)
    expect(rail).toHaveAttribute("data-fade", "both")
  })

  it("brings the selected chip into view, at once on the first render and smoothly when it changes", () => {
    const { rerender } = render(<Rail active="c" />)
    expect(scrollBy).toHaveBeenLastCalledWith({ left: 420 - (366 - RAIL_FADE_PX), behavior: "auto" })
    scrollBy.mockClear()
    rerender(<Rail active="b" />)
    // Already in view: nothing moves.
    expect(scrollBy).not.toHaveBeenCalled()
    rerender(<Rail active="c" />)
    expect(scrollBy).toHaveBeenLastCalledWith({ left: 420 - (366 - RAIL_FADE_PX), behavior: "smooth" })
  })

  it("brings a chip that takes keyboard focus into view", () => {
    render(<Rail active="a" />)
    scrollBy.mockClear()
    fireEvent.focusIn(screen.getByRole("tab", { name: "c" }))
    expect(scrollBy).toHaveBeenLastCalledWith({ left: 420 - (366 - RAIL_FADE_PX), behavior: "smooth" })
  })

  it("drops the fade once its chips change and all of them fit", async () => {
    render(<Rail active="a" />)
    const rail = screen.getByTestId("rail")
    expect(rail).toHaveAttribute("data-fade", "right")
    box.scrollWidth = 366
    act(() => {
      rail.append(document.createElement("span"))
    })
    await waitFor(() => expect(rail).toHaveAttribute("data-fade", "none"))
  })
})
