import { afterEach, describe, expect, it, vi } from "vitest"
import { createIdleSaver } from "../idle"

afterEach(() => {
  vi.useRealTimers()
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
})
