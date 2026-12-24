import { act, cleanup, render } from "@testing-library/react"
import { hydrateRoot } from "react-dom/client"
import { renderToString } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { sectionsForRows, useFirstPaintSections } from "../use-first-paint-sections"

function Sections({ first, total }: { first: number; total: number }) {
  return <p>{useFirstPaintSections(first, total)}</p>
}

let idle: (() => void)[] = []

beforeEach(() => {
  idle = []
  vi.stubGlobal("requestIdleCallback", (run: () => void) => idle.push(run))
  vi.stubGlobal("cancelIdleCallback", () => undefined)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe("a long page's first paint", () => {
  it("takes whole sections until it has the rows asked for", () => {
    expect(sectionsForRows([4, 5, 5, 4, 8], 10)).toBe(3)
    expect(sectionsForRows([4, 5], 20)).toBe(2)
    expect(sectionsForRows([], 20)).toBe(0)
  })

  it("is the first sections on the server, then the rest in idle moments", async () => {
    const host = document.createElement("div")
    host.innerHTML = renderToString(<Sections first={5} total={8} />)
    expect(host.textContent).toBe("5")
    let root!: ReturnType<typeof hydrateRoot>
    await act(async () => {
      root = hydrateRoot(host, <Sections first={5} total={8} />)
    })
    expect(host.textContent).toBe("5")
    await act(async () => idle.pop()?.())
    expect(host.textContent).toBe("7")
    await act(async () => idle.pop()?.())
    expect(host.textContent).toBe("8")
    act(() => root.unmount())
  })

  it("draws the rest at once when the visitor scrolls before the page is idle", async () => {
    const host = document.createElement("div")
    host.innerHTML = renderToString(<Sections first={5} total={17} />)
    let root!: ReturnType<typeof hydrateRoot>
    await act(async () => {
      root = hydrateRoot(host, <Sections first={5} total={17} />)
    })
    await act(async () => void window.dispatchEvent(new Event("scroll")))
    expect(host.textContent).toBe("17")
    act(() => root.unmount())
  })

  it("draws everything from the first render of a page reached inside the app, so going back keeps its place", () => {
    const { container } = render(<Sections first={5} total={17} />)
    expect(container.textContent).toBe("17")
  })
})
