import { afterEach, describe, expect, it, vi } from "vitest"

// Each mock's factory runs when its module is first imported, which is how these tests see a load start.
const state = vi.hoisted(() => ({ runtimeImports: 0, sandboxImports: 0 }))

vi.mock("@/app/components/avana-session-providers", () => {
  state.runtimeImports += 1
  return { ProductSessionRuntime: () => null }
})
vi.mock("@/app/lib/sandbox-mode/sandbox-session-providers", () => {
  state.sandboxImports += 1
  return { SandboxSessionProviders: () => null }
})

import {
  loadProductSessionRuntime,
  loadSandboxSessionProviders,
  startProductSessionRuntime,
} from "../product-session-runtime-loader"

afterEach(() => {
  vi.unstubAllEnvs()
})

// In this order: a module is imported once for the file, so each step adds to what the one before it loaded.
describe("the session's code, started as a page's code runs", () => {
  it("starts nothing in a unit test", async () => {
    startProductSessionRuntime(true)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(state).toEqual({ runtimeImports: 0, sandboxImports: 0 })
  })

  it("starts the session alone in a chain mode", async () => {
    vi.stubEnv("NODE_ENV", "production")
    startProductSessionRuntime(false)
    await vi.waitFor(() => expect(state.runtimeImports).toBe(1))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(state.sandboxImports).toBe(0)
  })

  it("starts the Sandbox tree with the session in Sandbox", async () => {
    vi.stubEnv("NODE_ENV", "production")
    startProductSessionRuntime(true)
    await vi.waitFor(() => expect(state.sandboxImports).toBe(1))
    expect(state.runtimeImports).toBe(1)
  })

  it("hands every caller the one load", async () => {
    expect(loadSandboxSessionProviders()).toBe(loadSandboxSessionProviders())
    expect(loadProductSessionRuntime()).toBe(loadProductSessionRuntime())
    expect((await loadSandboxSessionProviders()).SandboxSessionProviders).toBeTypeOf("function")
    expect((await loadProductSessionRuntime()).ProductSessionRuntime).toBeTypeOf("function")
    expect(state).toEqual({ runtimeImports: 1, sandboxImports: 1 })
  })
})
