import { afterEach, describe, expect, it, vi } from "vitest"

describe("open gate test mode", () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  it("NEVER opens in a production build, even if every flag is set (deploy safety)", async () => {
    vi.stubEnv("NODE_ENV", "production")
    vi.stubEnv("NEXT_PUBLIC_DEV_OPEN_GATE", "1")
    vi.stubEnv("NEXT_PUBLIC_PLAYWRIGHT_TEST_MODE", "1")
    const prod = await import("@/app/lib/test-mode")
    expect(prod.IS_OPEN_GATE_TEST_MODE).toBe(false)
    expect(prod.shouldUseOpenGateSession()).toBe(false)
  })

  it("opens in development for the Playwright e2e flag", async () => {
    vi.stubEnv("NODE_ENV", "development")
    vi.stubEnv("NEXT_PUBLIC_DEV_OPEN_GATE", "0")
    vi.stubEnv("NEXT_PUBLIC_PLAYWRIGHT_TEST_MODE", "1")
    const e2e = await import("@/app/lib/test-mode")
    expect(e2e.IS_OPEN_GATE_TEST_MODE).toBe(true)
    expect(e2e.shouldUseOpenGateSession()).toBe(true)
  })
})
