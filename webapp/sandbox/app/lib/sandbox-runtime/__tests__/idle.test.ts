import { afterEach, describe, expect, it, vi } from "vitest"
import { createIdleSaver, whenIdle } from "../idle"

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
  it("waits for the browser's idle callback", async () => {
    const { win, goIdle } = idleWindow()
    let done = false
    const idle = whenIdle(3_000, win).then(() => {
      done = true
    })
    await Promise.resolve()
    expect(done).toBe(false)
    goIdle()
    await idle
    expect(done).toBe(true)
  })

  it("falls back to a short delay where there is no idle callback", async () => {
    vi.useFakeTimers()
    let done = false
    void whenIdle(3_000, { setTimeout: (callback, ms) => setTimeout(callback, ms) }).then(() => {
      done = true
    })
    await vi.advanceTimersByTimeAsync(199)
    expect(done).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(done).toBe(true)
  })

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
