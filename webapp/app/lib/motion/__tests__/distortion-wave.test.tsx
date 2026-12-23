import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  actionWaveSurface,
  playDistortionWave,
  playSuccessGlow,
  successGlowRef,
  waveStrength,
} from "@/app/lib/motion/distortion-wave"

const overlays = () => Array.from(document.querySelectorAll<HTMLElement>("[data-wave-overlay]"))

function setMedia({ desktop = false, reduced = false }: { desktop?: boolean; reduced?: boolean }) {
  window.matchMedia = ((query: string) => ({
    matches: query.includes("reduced-motion") ? reduced : query.includes("min-width") ? desktop : false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia
}

function card(rect = { left: 600, top: 120, width: 420, height: 520 }) {
  const el = document.createElement("div")
  el.setAttribute("data-wave-surface", "")
  el.getBoundingClientRect = () => ({ ...rect, right: rect.left + rect.width, bottom: rect.top + rect.height, x: rect.left, y: rect.top, toJSON() {} })
  const button = document.createElement("button")
  el.appendChild(button)
  document.querySelector("main")!.appendChild(el)
  return { el, button }
}

let animate: ReturnType<typeof vi.fn>

beforeEach(() => {
  vi.useFakeTimers()
  document.body.innerHTML = "<main></main>"
  document.documentElement.classList.remove("dark")
  animate = vi.fn(() => ({ onfinish: null, cancel() {} }))
  HTMLElement.prototype.animate = animate as unknown as HTMLElement["animate"]
  vi.stubGlobal("requestAnimationFrame", vi.fn(() => 1))
  setMedia({})
})

afterEach(async () => {
  // Every run settles, so no state leaks from one test into the next.
  await vi.advanceTimersByTimeAsync(5000)
  vi.useRealTimers()
  vi.unstubAllGlobals()
  delete (HTMLElement.prototype as Partial<HTMLElement>).animate
  document.body.innerHTML = ""
})

describe("surface choice", () => {
  it("an action takes the whole page on a phone and its own card on desktop", () => {
    const { el, button } = card()
    setMedia({ desktop: false })
    expect(actionWaveSurface(button)).toBeNull()
    setMedia({ desktop: true })
    expect(actionWaveSurface(button)).toBe(el)
  })

  it("onboarding and Ask AI (no target) bend the main area with the lights over the whole window, on desktop too", () => {
    setMedia({ desktop: true })
    const button = document.createElement("button")
    document.querySelector("main")!.appendChild(button)
    void playDistortionWave(button)
    expect(document.querySelector("main")!.style.filter).toContain("#avana-distortion-wave")
    const [holder] = overlays()
    expect(holder!.style.left).toBe("0px")
    expect(holder!.style.width).toBe(`${window.innerWidth}px`)
    expect(holder!.style.height).toBe(`${window.innerHeight}px`)
  })

  it("a desktop action's wave and lights stay cut to its card", () => {
    setMedia({ desktop: true })
    const { el, button } = card()
    void playDistortionWave(button, actionWaveSurface(button))
    expect(el.style.filter).toContain("#avana-distortion-wave")
    expect(document.querySelector("main")!.style.filter).toBe("")
    const [holder] = overlays()
    expect([holder!.style.left, holder!.style.top, holder!.style.width, holder!.style.height]).toEqual(["600px", "120px", "420px", "520px"])
    expect(holder!.style.pointerEvents).toBe("none")
    // The rising pool and the ring.
    expect(holder!.children).toHaveLength(2)
  })

  it("the success light runs round the screen on a phone and round the card on desktop, never the whole desktop page", async () => {
    const { el } = card()
    const receipt = document.createElement("div")
    el.appendChild(receipt)

    setMedia({ desktop: false })
    successGlowRef(receipt)
    await vi.advanceTimersByTimeAsync(0)
    expect(overlays()[0]!.style.width).toBe(`${window.innerWidth}px`)
    await vi.advanceTimersByTimeAsync(3000)

    setMedia({ desktop: true })
    successGlowRef(receipt)
    await vi.advanceTimersByTimeAsync(0)
    expect(overlays()[0]!.style.left).toBe("600px")
    expect(overlays()[0]!.style.width).toBe("420px")
    await vi.advanceTimersByTimeAsync(3000)

    const loose = document.createElement("div")
    document.querySelector("main")!.appendChild(loose)
    successGlowRef(loose)
    await vi.advanceTimersByTimeAsync(0)
    expect(overlays()).toHaveLength(0)
  })
})

describe("reduced motion", () => {
  it("the press is a short fade of the light where it is: no bend, no ring, no rise, the page never dimmed", async () => {
    setMedia({ reduced: true })
    const button = document.createElement("button")
    document.body.appendChild(button)
    const done = playDistortionWave(button)
    const main = document.querySelector("main")!
    expect(main.style.filter).toBe("")
    expect(document.getElementById("avana-distortion-wave-svg")).toBeNull()
    expect(overlays()[0]!.children).toHaveLength(1)
    expect(button.hasAttribute("data-wave-lift")).toBe(false)
    // Only the pool's opacity moves; nothing animates the page itself.
    for (const call of animate.mock.calls) {
      for (const frame of call[0] as Keyframe[]) expect(Object.keys(frame).filter((key) => key !== "offset")).toEqual(["opacity"])
    }
    expect(animate.mock.contexts).not.toContain(main)
    await vi.advanceTimersByTimeAsync(300)
    await done
    expect(overlays()).toHaveLength(0)
  })

  it("the success light only fades its halo, no travelling line", async () => {
    setMedia({ reduced: true })
    void playSuccessGlow(null)
    await vi.advanceTimersByTimeAsync(0)
    expect(overlays()[0]!.children).toHaveLength(1)
    const rotates = animate.mock.calls.some((call) => (call[0] as Keyframe[]).some((frame) => "transform" in frame))
    expect(rotates).toBe(false)
  })
})

describe("cleanup", () => {
  it("the wave leaves nothing behind: overlay gone, filter and lift attribute restored", async () => {
    const main = document.querySelector("main")!
    main.style.filter = "saturate(1.1)"
    const button = document.createElement("button")
    main.appendChild(button)
    const done = playDistortionWave(button)
    expect(button.hasAttribute("data-wave-lift")).toBe(true)
    expect(overlays()).toHaveLength(1)
    // A second press while it runs joins it rather than stacking another overlay.
    expect(playDistortionWave(button)).toBe(done)
    expect(overlays()).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1700)
    await done
    expect(overlays()).toHaveLength(0)
    expect(main.style.filter).toBe("saturate(1.1)")
    expect(button.hasAttribute("data-wave-lift")).toBe(false)
  })

  it("the page leaving the screen (the wallet app opening) clears the wave at once, no frozen ring left", async () => {
    const button = document.createElement("button")
    document.querySelector("main")!.appendChild(button)
    const done = playDistortionWave(button)
    expect(overlays()).toHaveLength(1)
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden")
    document.dispatchEvent(new Event("visibilitychange"))
    await done
    expect(overlays()).toHaveLength(0)
    expect(button.hasAttribute("data-wave-lift")).toBe(false)
    visibility.mockRestore()
  })

  it("the success light plays once, waits at most a moment for a running wave, and removes itself", async () => {
    const button = document.createElement("button")
    document.querySelector("main")!.appendChild(button)
    void playDistortionWave(button)
    const glow = playSuccessGlow(null)
    // React's strict mode attaches a ref twice: the second call joins the first.
    expect(playSuccessGlow(null)).toBe(glow)
    await vi.advanceTimersByTimeAsync(0)
    expect(overlays()).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(700)
    expect(overlays()).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(2500)
    await glow
    expect(overlays()).toHaveLength(0)
  })

  it("does nothing on a page that cannot animate, and leaves no node", async () => {
    delete (HTMLElement.prototype as Partial<HTMLElement>).animate
    await playSuccessGlow(null).then(() => undefined)
    const done = playDistortionWave(null)
    await vi.advanceTimersByTimeAsync(300)
    await done
    expect(overlays()).toHaveLength(0)
    expect(document.querySelector("main")!.style.filter).toBe("")
  })
})

describe("wave strength", () => {
  it("rises to its peak at 30% and settles to zero, smooth through the peak", () => {
    expect(waveStrength(0)).toBe(0)
    expect(waveStrength(1)).toBe(0)
    expect(waveStrength(0.3)).toBeCloseTo(1, 5)
    expect(Math.abs(waveStrength(0.29) - waveStrength(0.31))).toBeLessThan(0.01)
  })
})
