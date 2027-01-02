import { afterEach, describe, expect, it, vi } from "vitest"
import { createIdleSaver, yieldToMain } from "../idle"

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function idleWindow() {
  const callbacks: (() => void)[] = []
  return {
    win: {
      requestIdleCallback: (callback: () => void) => {
        callbacks.push(callback)
        return callbacks.length
      },
      setTimeout: (callback: () => void, ms: number) => setTimeout(callback, ms),
    },
    goIdle: () => callbacks.splice(0).forEach((callback) => callback()),
  }
}

describe("Sandbox engine idle scheduling", () => {

  it("saves once after a burst of changes settles, at an idle moment", async () => {
    vi.useFakeTimers()
    const { win, goIdle } = idleWindow()
    const save = vi.fn()
    const saver = createIdleSaver(save, 2_000, 2_000, win)
    saver.schedule()
    await vi.advanceTimersByTimeAsync(1_500)
    saver.schedule()
    saver.schedule()
    await vi.advanceTimersByTimeAsync(1_999)
    goIdle()
    expect(save).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    goIdle()
    await Promise.resolve()
    expect(save).toHaveBeenCalledTimes(1)
  })

  it("saves at once when the tab goes away, and not again afterwards", async () => {
    vi.useFakeTimers()
    const { win, goIdle } = idleWindow()
    const save = vi.fn()
    const saver = createIdleSaver(save, 2_000, 2_000, win)
    saver.schedule()
    saver.flush()
    expect(save).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(5_000)
    goIdle()
    await Promise.resolve()
    expect(save).toHaveBeenCalledTimes(1)
    saver.flush()
    expect(save).toHaveBeenCalledTimes(1)
  })

  it("yields to a later task, never in the same one", async () => {
    vi.useFakeTimers()
    vi.stubGlobal("scheduler", undefined)
    let resumed = false
    void yieldToMain().then(() => (resumed = true))
    await Promise.resolve()
    expect(resumed).toBe(false)
    await vi.advanceTimersByTimeAsync(0)
    expect(resumed).toBe(true)
  })

  it("yields through the browser's scheduler where it has one", async () => {
    const yieldNow = vi.fn(() => Promise.resolve())
    vi.stubGlobal("scheduler", { yield: yieldNow })
    await yieldToMain()
    expect(yieldNow).toHaveBeenCalledTimes(1)
  })
})
