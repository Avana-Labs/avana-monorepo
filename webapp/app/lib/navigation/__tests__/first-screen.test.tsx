import { act, cleanup, render } from "@testing-library/react"
import { Suspense, useState } from "react"
import { renderToString } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const router = vi.hoisted(() => ({ bfcacheId: undefined as string | undefined }))
vi.mock("next/navigation", () => ({ useRouter: () => router }))

import {
  BelowFirstScreen,
  groupedRowsOnFirstScreen,
  groupedRowsReserve,
  rowsOnFirstScreen,
  useFirstScreenCount,
} from "../first-screen"

const SERVED = "_b_0_"
const CLICKED = "_b_4_"

function Rows({ total = 10, first = 3 }: { total?: number; first?: number }) {
  const count = useFirstScreenCount(total, first)
  return (
    <ul>
      {Array.from({ length: count }, (_, index) => (
        <li key={index}>row {index + 1}</li>
      ))}
    </ul>
  )
}

let frames: (() => void)[] = []
/** The frame under way is painted, and what waited for it runs. */
const paint = () =>
  act(() => {
    for (const frame of frames.splice(0)) frame()
    vi.runOnlyPendingTimers()
  })
const rows = (container: HTMLElement) => container.querySelectorAll("li").length

beforeEach(() => {
  frames = []
  vi.useFakeTimers()
  vi.stubGlobal("requestAnimationFrame", (run: () => void) => frames.push(run))
  vi.stubGlobal("cancelAnimationFrame", (id: number) => void (frames[id - 1] = () => undefined))
  router.bfcacheId = CLICKED
  window.history.replaceState(null, "", "/earn")
  // A press ends a back/forward move left by an earlier test.
  window.dispatchEvent(new Event("pointerdown"))
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("a page opened by a click", () => {
  it("draws its first screen, then every row once that frame is painted", () => {
    const { container } = render(<Rows />)
    expect(rows(container)).toBe(3)
    paint()
    expect(rows(container)).toBe(10)
    expect(container.textContent).toContain("row 10")
  })

  it("holds the room of a section below the first screen for that frame", () => {
    const { container } = render(
      <BelowFirstScreen reserve={480}>
        <h2>Risk</h2>
      </BelowFirstScreen>,
    )
    expect(container.querySelector("h2")).toBeNull()
    expect((container.firstElementChild as HTMLElement).style.height).toBe("480px")
    expect(container.firstElementChild).toHaveAttribute("aria-hidden", "true")
    paint()
    expect(container.innerHTML).toBe("<h2>Risk</h2>")
  })
})

describe("a page that must be whole at once", () => {
  it("is every row in the server's HTML and in the page that adopts it", () => {
    router.bfcacheId = SERVED
    expect(renderToString(<Rows />).match(/<li>/g)).toHaveLength(10)
    const { container } = render(<Rows />)
    expect(rows(container)).toBe(10)
  })

  it("is every row where there is no router id", () => {
    router.bfcacheId = undefined
    const { container } = render(<Rows />)
    expect(rows(container)).toBe(10)
  })

  it("is every row on a back/forward move, until the next press", () => {
    window.dispatchEvent(new PopStateEvent("popstate"))
    const back = render(<Rows />)
    expect(rows(back.container)).toBe(10)
    back.unmount()
    window.dispatchEvent(new Event("pointerdown"))
    const clicked = render(<Rows />)
    expect(rows(clicked.container)).toBe(3)
  })

  it("is every row when the address names a place in the page", () => {
    window.history.replaceState(null, "", "/earn#markets")
    const { container } = render(<Rows />)
    expect(rows(container)).toBe(10)
  })
})

describe("a page kept hidden", () => {
  /** Hides its rows in place of unmounting them, as the router does with a page that was left. */
  let hide: (hidden: boolean) => void = () => undefined
  let release: () => void = () => undefined
  function Waits({ on }: { on: boolean }) {
    if (on) throw new Promise<void>((resolve) => (release = resolve))
    return null
  }
  function Kept() {
    const [hidden, setHidden] = useState(false)
    hide = setHidden
    return (
      <Suspense fallback={<p>elsewhere</p>}>
        <Rows />
        <Waits on={hidden} />
      </Suspense>
    )
  }
  const leave = (to: string) => {
    act(() => {
      window.history.pushState(null, "", to)
      hide(true)
    })
    // The moment after, when the address tells whether the page was left.
    act(() => void vi.runOnlyPendingTimers())
  }
  const comeBack = async () => {
    await act(async () => {
      hide(false)
      release()
    })
  }

  it("goes back to its first screen, and a click shows that first", async () => {
    const { container } = render(<Kept />)
    paint()
    expect(rows(container)).toBe(10)
    leave("/borrow")
    window.history.pushState(null, "", "/earn")
    await comeBack()
    expect(rows(container)).toBe(3)
    paint()
    expect(rows(container)).toBe(10)
  })

  it("is whole in the frame a back/forward move shows it", async () => {
    const { container } = render(<Kept />)
    paint()
    leave("/borrow")
    act(() => void window.dispatchEvent(new PopStateEvent("popstate")))
    window.history.replaceState(null, "", "/earn")
    await comeBack()
    expect(rows(container)).toBe(10)
  })

  it("is whole when a link to a place inside it is pressed", async () => {
    const { container } = render(<Kept />)
    paint()
    leave("/borrow")
    const link = document.createElement("a")
    link.href = "/earn#markets"
    document.body.append(link)
    act(() => link.click())
    link.remove()
    await comeBack()
    expect(rows(container)).toBe(10)
  })

  it("keeps every row when hidden without leaving its address", async () => {
    const { container } = render(<Kept />)
    paint()
    leave("/earn")
    await comeBack()
    expect(rows(container)).toBe(10)
  })
})

describe("what a first screen holds", () => {
  beforeEach(() => vi.stubGlobal("innerHeight", 900))

  it("counts the rows down to the window's bottom, and one more", () => {
    expect(rowsOnFirstScreen(66, 504)).toBe(7)
    expect(rowsOnFirstScreen(66, 2000)).toBe(1)
  })

  it("takes each group's rows down to the window's bottom, and at least a row of a group that starts on screen", () => {
    const layout = { abovePx: 440, headPx: 101, rowPx: 66, gapPx: 56 }
    const drawn = groupedRowsOnFirstScreen([3, 5, 8, 8], layout)
    expect(drawn).toEqual([3, 1, 0, 0])
    // The four rows left of the second group, and two whole groups of eight.
    expect(groupedRowsReserve([3, 5, 8, 8], drawn, layout)).toBe(4 * 66 + 2 * (8 * 66 + 101 + 56))
  })

  it("is every row when there is nothing below the window", () => {
    expect(groupedRowsOnFirstScreen([2], { abovePx: 100, headPx: 101, rowPx: 66, gapPx: 56 })).toEqual([2])
  })
})
