import { describe, expect, it, vi } from "vitest"
import { renderHook } from "@testing-library/react"
import { useGasRefill } from "../gas-refill"

// A chain page (Umbrella on Sepolia) with a signed-in wallet and no ConvexProvider.
vi.mock("@/app/lib/network-mode/client", () => ({ useNetworkMode: () => "sepolia" }))
const session = vi.hoisted(() => ({ wallet: "0xAbC0000000000000000000000000000000000001" }))
vi.mock("@/app/lib/siwe/auth-store", () => ({ subscribeSiwe: () => () => {}, getSiweSession: () => session }))
vi.mock("@/app/lib/convex/has-convex-client", () => ({ hasConvexClient: true }))

describe("useGasRefill without a ConvexProvider", () => {
  it("renders without reading Convex and offers no Get gas step", () => {
    const { result } = renderHook(() => useGasRefill())
    expect(result.current).toEqual({ low: false, phase: "idle" })
  })
})
