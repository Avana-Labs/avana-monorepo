import { act, cleanup, render } from "@testing-library/react"
import { hydrateRoot } from "react-dom/client"
import { renderToString } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { shownBelow, shownFrom, useWindowTier } from "../use-window-tier"
import { unstubWindow } from "./window-width-test-utils"

/** A part with a phone layout and a layout from 768px, as the heroes draw them. */
function Part() {
  const tier = useWindowTier()
  return (
    <p data-tier={String(tier)}>
      {shownFrom(tier, "md") ? <span>wide</span> : null}
      {shownBelow(tier, "md") ? <span>phone</span> : null}
    </p>
  )
}

let width = 1440
let listeners = new Set<() => void>()
const resizeTo = (px: number) =>
  act(() => {
    width = px
    for (const listener of listeners) listener()
  })
let idle: (() => void)[] = []

beforeEach(() => {
  width = 1440
  listeners = new Set()
  idle = []
  vi.stubGlobal("requestIdleCallback", (run: () => void) => idle.push(run))
  vi.stubGlobal("cancelIdleCallback", () => undefined)
  vi.stubGlobal("matchMedia", (query: string) => ({
    get matches() {
      return width >= Number(/min-width: (\d+)px/.exec(query)?.[1])
    },
    addEventListener: (_: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
  }))
})
afterEach(() => {
  cleanup()
  unstubWindow()
})

describe("the window's width tier", () => {
  it("says which layouts a width shows; every layout while the width is not known", () => {
    expect(shownFrom("lg", "md")).toBe(true)
    expect(shownFrom("md", "md")).toBe(true)
    expect(shownFrom("sm", "md")).toBe(false)
    expect(shownBelow("sm", "md")).toBe(true)
    expect(shownBelow("phone", "sm")).toBe(true)
    expect(shownBelow("md", "md")).toBe(false)
    expect(shownFrom(null, "xl")).toBe(true)
    expect(shownBelow(null, "sm")).toBe(true)
  })

  it("is known from the first render of a part drawn in the browser: one layout", () => {
    const wide = render(<Part />)
    expect(wide.container.textContent).toBe("wide")
    expect(wide.container.firstElementChild).toHaveAttribute("data-tier", "xl")
    wide.unmount()
    width = 375
    expect(render(<Part />).container.textContent).toBe("phone")
  })

  it("reads each breakpoint", () => {
    for (const [px, tier] of [[375, "phone"], [640, "sm"], [768, "md"], [1024, "lg"], [1280, "xl"]] as const) {
      width = px
      const { container, unmount } = render(<Part />)
      expect(container.firstElementChild).toHaveAttribute("data-tier", tier)
      unmount()
    }
  })

  it("follows the window when it is resized", () => {
    const { container } = render(<Part />)
    resizeTo(375)
    expect(container.textContent).toBe("phone")
    resizeTo(900)
    expect(container.textContent).toBe("wide")
  })

  it("draws every layout in the server's HTML and in the page that adopts it, one once the page is idle", async () => {
    width = 375
    const host = document.createElement("div")
    host.innerHTML = renderToString(<Part />)
    expect(host.textContent).toBe("widephone")
    let root!: ReturnType<typeof hydrateRoot>
    await act(async () => {
      root = hydrateRoot(host, <Part />)
    })
    expect(host.textContent).toBe("widephone")
    await act(async () => idle.shift()?.())
    expect(host.textContent).toBe("phone")
    act(() => root.unmount())
  })

  it("draws every layout where the window cannot say its width", () => {
    vi.stubGlobal("matchMedia", undefined)
    expect(render(<Part />).container.textContent).toBe("widephone")
  })
})
