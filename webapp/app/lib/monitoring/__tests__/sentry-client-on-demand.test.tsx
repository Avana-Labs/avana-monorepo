import { beforeEach, expect, it, vi } from "vitest"

const sentry = vi.hoisted(() => ({
  init: vi.fn(),
  captureEvent: vi.fn(),
  captureException: vi.fn(),
  captureRouterTransitionStart: vi.fn(),
}))
vi.mock("@sentry/nextjs", () => sentry)
vi.mock("@/app/lib/web3/schedule-idle", () => ({ scheduleIdle: (run: () => void) => run() }))
vi.mock("@/app/lib/monitoring/sentry-enabled", () => ({ isSentryEnabled: () => true }))

beforeEach(() => {
  vi.resetModules()
  sentry.init.mockClear()
})
const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

it("loads the SDK for the first error, not for a visit without one", async () => {
  vi.spyOn(Math, "random").mockReturnValue(0.5)
  const { scheduleSentryLoad } = await import("../sentry-client")
  scheduleSentryLoad()
  window.dispatchEvent(new Event("load"))
  await settle()
  expect(sentry.init).not.toHaveBeenCalled()
  window.dispatchEvent(new ErrorEvent("error", { error: new Error("boom"), message: "boom" }))
  await vi.waitFor(() => expect(sentry.init).toHaveBeenCalledTimes(1))
  expect(sentry.init.mock.calls[0][0].tracesSampleRate).toBe(0)
})

it("loads it at idle for the one visit in ten that is traced", async () => {
  vi.spyOn(Math, "random").mockReturnValue(0.05)
  const { scheduleSentryLoad } = await import("../sentry-client")
  scheduleSentryLoad()
  window.dispatchEvent(new Event("load"))
  await vi.waitFor(() => expect(sentry.init).toHaveBeenCalledTimes(1))
})
