import { act, cleanup, render } from "@testing-library/react"
import type { ReactNode } from "react"
import { hydrateRoot } from "react-dom/client"
import { renderToString } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// The page's own "after the first frame" switch, set by hand here: false for a click's first frame and while the page
// is kept behind another, true otherwise.
const gate = vi.hoisted(() => ({ whole: true, listeners: new Set<() => void>() }))
vi.mock("@/app/lib/navigation/first-screen", async () => {
  const { useSyncExternalStore } = await import("react")
  const subscribe = (listener: () => void) => {
    gate.listeners.add(listener)
    return () => void gate.listeners.delete(listener)
  }
  return { useAfterFirstFrame: () => useSyncExternalStore(subscribe, () => gate.whole, () => true) }
})

import { sectionsForRows, useFirstPaintParts } from "../use-first-paint-sections"
import { stubIdleMoments, unstubWindow } from "./window-width-test-utils"

const IDS = ["a", "b", "c", "d", "e", "f", "g", "h"]

function List({
  server = IDS.length,
  onScreen = 2,
  keep,
  measure,
}: {
  server?: number
  onScreen?: number
  keep?: (id: string) => boolean
  measure?: boolean
}) {
  const parts = useFirstPaintParts(IDS, { server, onScreen: () => onScreen, estimate: () => 100, gap: 10, keep, measure })
  const items: ReactNode[] = []
  for (let index = 0; index < IDS.length; index += 1) {
    const id = IDS[index]!
    if (parts.drawn(index)) {
      items.push(
        <li key={id} ref={parts.watch(id)} data-part={id}>
          {id}
        </li>,
      )
      continue
    }
    let end = index + 1
    while (end < IDS.length && !parts.drawn(end)) end += 1
    items.push(<li key={`room-${id}`} ref={parts.watch(id)} data-room="" style={{ height: parts.room(index, end) }} />)
    index = end - 1
  }
  return <ul data-served={parts.served}>{items}</ul>
}

const drawn = (host: Element) => [...host.querySelectorAll("[data-part]")].map((part) => part.textContent).join("")
const rooms = (host: Element) => [...host.querySelectorAll<HTMLElement>("[data-room]")].map((room) => room.style.height)

let idle = stubIdleMoments()
const idleMoment = () => act(async () => void idle.next())
const setWhole = (whole: boolean) =>
  act(() => {
    gate.whole = whole
    for (const listener of gate.listeners) listener()
  })

let onScreenChange: IntersectionObserverCallback = () => undefined
let onResize: ResizeObserverCallback = () => undefined
const part = (host: Element, id: string) => host.querySelector(`[data-part=${id}]`)!
/** The browser reports whether `target` is on screen, and how tall its box is. */
const seen = (target: Element, isIntersecting: boolean, height = 100) =>
  onScreenChange(
    [{ target, isIntersecting, boundingClientRect: { height } } as unknown as IntersectionObserverEntry],
    {} as IntersectionObserver,
  )
/** Where the room for the parts not drawn starts down the page (px). */
let roomTop = 5_000

beforeEach(() => {
  idle = stubIdleMoments()
  gate.whole = true
  roomTop = 5_000
  vi.stubGlobal("innerHeight", 768)
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: IntersectionObserverCallback) {
        onScreenChange = callback
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: ResizeObserverCallback) {
        onResize = callback
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(() => ({ top: roomTop }) as DOMRect)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  unstubWindow()
})

describe("a long page's first paint", () => {
  it("takes whole sections until it has the rows asked for", () => {
    expect(sectionsForRows([4, 5, 5, 4, 8], 10)).toBe(3)
    expect(sectionsForRows([4, 5], 20)).toBe(2)
    expect(sectionsForRows([], 20)).toBe(0)
  })

  it("is the first parts on the server, then the rest in idle moments", async () => {
    const host = document.createElement("div")
    host.innerHTML = renderToString(<List server={3} />)
    expect(drawn(host)).toBe("abc")
    let root!: ReturnType<typeof hydrateRoot>
    await act(async () => {
      root = hydrateRoot(host, <List server={3} />)
    })
    expect(drawn(host)).toBe("abc")
    // The caller still draws what the server sent in place of the others.
    expect(host.querySelector("ul")).toHaveAttribute("data-served", "true")
    await idleMoment()
    expect(drawn(host)).toBe("abcde")
    await idleMoment()
    expect(drawn(host)).toBe("abcdefg")
    await idleMoment()
    expect(drawn(host)).toBe("abcdefgh")
    expect(rooms(host)).toEqual([])
    act(() => root.unmount())
  })

  it("draws everything from the first render of a page that is whole at once", () => {
    const { container } = render(<List />)
    expect(drawn(container)).toBe("abcdefgh")
    expect(idle.count()).toBe(0)
  })
})

describe("a page opened by a click", () => {
  it("draws its first screen and holds the exact room of the rest, then draws it in steps", async () => {
    gate.whole = false
    const { container } = render(<List />)
    expect(drawn(container)).toBe("ab")
    // Six parts of 100px and the five gaps between them.
    expect(rooms(container)).toEqual(["650px"])
    expect(container.querySelector("ul")).toHaveAttribute("data-served", "false")
    // Nothing more until that frame is painted.
    expect(idle.count()).toBe(0)
    setWhole(true)
    await idleMoment()
    expect(drawn(container)).toBe("abcd")
    expect(rooms(container)).toEqual(["430px"])
    await idleMoment()
    await idleMoment()
    expect(drawn(container)).toBe("abcdefgh")
    expect(rooms(container)).toEqual([])
  })

  it("draws every part that starts on the first screen before that frame is painted", () => {
    gate.whole = false
    // The room starts 500px down a 768px window: parts at 500, 610 and 720 are on screen.
    roomTop = 500
    const { container } = render(<List />)
    expect(drawn(container)).toBe("abcde")
    expect(rooms(container)).toEqual(["320px"])
  })

  it("draws the rest at once on a key, which may walk to any row", () => {
    gate.whole = false
    const { container } = render(<List />)
    setWhole(true)
    act(() => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab" })))
    expect(drawn(container)).toBe("abcdefgh")
  })

  it("does not wait for an idle moment once the visitor scrolls", () => {
    vi.useFakeTimers()
    gate.whole = false
    const { container } = render(<List />)
    act(() => void window.dispatchEvent(new Event("scroll")))
    setWhole(true)
    expect(idle.count()).toBe(0)
    act(() => void vi.advanceTimersByTime(0))
    expect(drawn(container)).toBe("abcd")
    vi.useRealTimers()
  })
})

describe("a page kept behind another", () => {
  it("gives back all but its first screen, what was on screen and what holds state of its own", async () => {
    const { container } = render(<List keep={(id) => id === "h"} measure />)
    expect(drawn(container)).toBe("abcdefgh")
    act(() => {
      seen(part(container, "e"), true)
      // A part taller than its estimate keeps the height it was measured at.
      onResize([{ target: part(container, "d"), borderBoxSize: [{ blockSize: 150 }] } as unknown as ResizeObserverEntry], {} as ResizeObserver)
    })
    setWhole(false)
    expect(drawn(container)).toBe("abeh")
    // c and d (100 + 150 and their gap), then f and g.
    expect(rooms(container)).toEqual(["260px", "210px"])
    // Shown again by a click: the rest comes back in steps.
    setWhole(true)
    await idleMoment()
    expect(drawn(container)).toBe("abcdeh")
    await idleMoment()
    await idleMoment()
    expect(drawn(container)).toBe("abcdefgh")
    expect(rooms(container)).toEqual([])
  })

  it("forgets a part that left the screen before the page did", () => {
    const { container } = render(<List />)
    const e = part(container, "e")
    act(() => seen(e, true))
    act(() => seen(e, false, 100))
    setWhole(false)
    expect(drawn(container)).toBe("ab")
  })

  it("still counts a part as on screen when it lost its box with the page", () => {
    const { container } = render(<List />)
    const e = part(container, "e")
    act(() => seen(e, true))
    // The whole page is taken off screen: its parts have no size.
    act(() => seen(e, false, 0))
    setWhole(false)
    expect(drawn(container)).toBe("abe")
  })
})
