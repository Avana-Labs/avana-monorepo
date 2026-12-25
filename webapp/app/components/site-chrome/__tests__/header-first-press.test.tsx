import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { preloadedComponent } from "@/app/components/preloaded-component"
import { earlyPressScript, takeEarlyPress } from "../early-press"
import { REPEAT_PRESS_MS, useDeferredPanel, type PanelControl } from "../use-deferred-panel"

type PanelProps = { control: PanelControl }

function Panel({ control }: PanelProps) {
  return control.open ? <div role="dialog">panel</div> : null
}

/** A header button whose panel's code arrives (or fails) only when the test says so. */
function headerButton(name = "Bell") {
  const downloads: { arrive: () => Promise<void>; fail: () => Promise<void> }[] = []
  const Lazy = preloadedComponent<PanelProps>(
    () =>
      new Promise((resolve, reject) => {
        downloads.push({
          arrive: () => act(async () => resolve(Panel)),
          fail: () => act(async () => reject(new Error("offline"))),
        })
      }),
    () => null,
  )
  function Button() {
    const panel = useDeferredPanel(Lazy)
    return (
      <>
        <button type="button" aria-label={name} {...panel.triggerProps} />
        {panel.used ? <Lazy control={panel.control} /> : null}
      </>
    )
  }
  return { Button, downloads }
}

const press = (name = "Bell") => fireEvent.click(screen.getByRole("button", { name }))
const dialog = () => screen.queryByRole("dialog")

let now = 10_000
beforeEach(() => {
  now = 10_000
  vi.spyOn(performance, "now").mockImplementation(() => now)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe("a header button while its panel loads", () => {
  it.each([1, 2, 5])("ends with the panel open after %i presses", async (presses) => {
    const { Button, downloads } = headerButton()
    render(<Button />)
    const button = screen.getByRole("button", { name: "Bell" })
    for (let i = 0; i < presses; i++) press()
    expect(dialog()).toBeNull()
    await downloads[0].arrive()
    expect(dialog()).not.toBeNull()
    expect(screen.getByRole("button", { name: "Bell" })).toBe(button)
  })

  it("shows the press at once and keeps its name", async () => {
    const { Button, downloads } = headerButton()
    render(<Button />)
    press()
    const button = screen.getByRole("button", { name: "Bell" })
    expect(button).toHaveAttribute("data-panel-loading")
    expect(button).toHaveAttribute("aria-busy", "true")
    await downloads[0].arrive()
    expect(button).not.toHaveAttribute("data-panel-loading")
    expect(button).toHaveAttribute("aria-expanded", "true")
  })

  it("keeps the panel open when a repeat press lands just after it showed, then closes on one press", async () => {
    const { Button, downloads } = headerButton()
    render(<Button />)
    press()
    await downloads[0].arrive()
    now += 50
    press()
    expect(dialog()).not.toBeNull()
    now += REPEAT_PRESS_MS
    press()
    expect(dialog()).toBeNull()
    press()
    expect(dialog()).not.toBeNull()
  })

  it("tries a failed download again and still opens", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    const { Button, downloads } = headerButton()
    render(<Button />)
    press()
    await downloads[0].fail()
    await act(async () => vi.advanceTimersByTime(2_000))
    expect(downloads).toHaveLength(2)
    await downloads[1].arrive()
    expect(dialog()).not.toBeNull()
  })

  it("opens only the last button pressed", async () => {
    const bell = headerButton("Bell")
    const gear = headerButton("Gear")
    render(
      <>
        <bell.Button />
        <gear.Button />
      </>,
    )
    press("Bell")
    press("Gear")
    await gear.downloads[0].arrive()
    await bell.downloads[0].arrive()
    expect(screen.getAllByRole("dialog")).toHaveLength(1)
    expect(screen.getByRole("button", { name: "Bell" })).toHaveAttribute("aria-expanded", "false")
    expect(screen.getByRole("button", { name: "Gear" })).toHaveAttribute("aria-expanded", "true")
  })
})

describe("a press before the page is live", () => {
  beforeEach(() => {
    document.body.innerHTML = `<header data-site-header><button id="bell"><svg id="icon"></svg></button><span data-wallet-control="desktop"><span id="connect">Connect</span></span></header><main id="page"></main>`
    // The page runs it inline in <head>.
    new Function(earlyPressScript)()
  })
  afterEach(() => {
    window.__avanaEarlyPress?.()
    document.body.innerHTML = ""
  })
  const pressOn = (id: string) => fireEvent.click(document.getElementById(id)!)

  it("is kept once, however many times it is pressed, and reaches the button afterwards", () => {
    const bell = document.getElementById("bell")!
    const onClick = vi.fn()
    bell.addEventListener("click", onClick)
    pressOn("icon")
    pressOn("bell")
    expect(onClick).not.toHaveBeenCalled()
    takeEarlyPress()?.click()
    expect(onClick).toHaveBeenCalledTimes(1)
    expect(takeEarlyPress()).toBeNull()
    pressOn("bell")
    expect(onClick).toHaveBeenCalledTimes(2)
  })

  it("follows the wallet control to the button that replaces its first drawing", () => {
    pressOn("connect")
    document.querySelector("[data-wallet-control]")!.innerHTML = `<button id="live">Connect</button>`
    expect(takeEarlyPress()?.id).toBe("live")
  })

  it("is dropped by a press elsewhere on the page", () => {
    pressOn("bell")
    pressOn("page")
    expect(takeEarlyPress()).toBeNull()
  })
})
