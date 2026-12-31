import { renderHook } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"

const engine = vi.hoisted(() => ({ umbrella: undefined as Record<string, unknown> | undefined }))
vi.mock("@sandbox/app/lib/avana-session/avana-sessions-context", () => ({ useOptionalAvanaSessions: () => ({ umbrella: engine.umbrella }) }))

import { useUmbrella } from "@/app/lib/umbrella/session"
import { SandboxUmbrellaProvider } from "../umbrella-provider"

const market = { symbol: "USDC", priceUsd: 1, totalStakedUsd: 1_000_000, targetCoverageUsd: 2_000_000, deficitOffsetUsd: 0, currentDeficitUsd: 0, apy: 5 }
const hydrated = {
  isHydrated: true,
  markets: { usdc: market },
  marketOrder: ["usdc"],
  positions: { usdc: { amount: 2_500, tranches: [], cooldownAmount: 0, pendingRewardsUsd: 0 } },
  walletBalances: { usdc: 100 },
}
const starting = { isHydrated: false, markets: { usdc: market }, marketOrder: ["usdc"], positions: {}, walletBalances: {} }

const wrapper = ({ children }: { children: ReactNode }) => <SandboxUmbrellaProvider>{children}</SandboxUmbrellaProvider>

afterEach(() => {
  engine.umbrella = undefined
  window.sessionStorage.clear()
})

describe("the Sandbox Umbrella page on a reload", () => {
  it("shows the tab's last stake while the engine starts, and waits for the engine to act", () => {
    engine.umbrella = hydrated
    renderHook(() => useUmbrella(), { wrapper }).unmount()
    engine.umbrella = starting
    const { result } = renderHook(() => useUmbrella(), { wrapper })
    expect(result.current.loaded).toBe(true)
    expect(result.current.live).toBe(false)
    expect(Number(result.current.entries[0]!.position!.staked) / 1e18).toBe(2_500)
  })

  it("waits in a new tab, and acts once the engine is in", () => {
    engine.umbrella = starting
    const { result, rerender } = renderHook(() => useUmbrella(), { wrapper })
    expect(result.current.loaded).toBe(false)
    expect(result.current.entries[0]!.position).toBeUndefined()
    engine.umbrella = hydrated
    rerender()
    expect(result.current.loaded).toBe(true)
    expect(result.current.live).toBe(true)
  })
})
