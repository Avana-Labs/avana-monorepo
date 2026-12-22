import { act, cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

// The tab's Sandbox engine, as `getSiweConvexClient` returns it on a Sandbox page.
const engine = vi.hoisted(() => {
  const listeners = new Set<() => void>()
  const state = { value: undefined as unknown, asked: [] as string[] }
  return {
    state,
    listeners,
    client: {
      watchQuery: (_query: unknown, args: { wallet: string }) => {
        state.asked.push(args.wallet)
        return {
          onUpdate: (callback: () => void) => {
            listeners.add(callback)
            return () => listeners.delete(callback)
          },
          localQueryResult: () => state.value,
        }
      },
    },
  }
})
vi.mock("@/app/lib/convex/siwe-convex-provider", () => ({ getSiweConvexClient: () => engine.client }))
// The nearest provider is another backend (Ask AI's): a read sent there answers nothing.
const nearest = vi.hoisted(() => ({ useQuery: vi.fn(() => null) }))
vi.mock("convex/react", () => ({ useQuery: nearest.useQuery }))

import { useSandboxLoopAvailableBalances, useSandboxWalletBalances } from "../wallet-balances"

function Probe() {
  const rows = useSandboxWalletBalances("sandbox-wallet")
  const loop = useSandboxLoopAvailableBalances("sandbox-wallet")
  return (
    <div data-testid="rows">
      {rows === undefined ? "loading" : rows.map((row) => `${row.assetId}:${row.sourceType}`).join(",")}|{loop?.length ?? "loading"}
    </div>
  )
}

afterEach(() => {
  cleanup()
  engine.state.value = undefined
  engine.state.asked = []
  engine.listeners.clear()
})

// Fable round 3 (22 Dec 2026): Ask AI's panel read "Wallet · 0, $0.00" beside a Portfolio of 20 tokens.
describe("the Sandbox wallet's balances", () => {
  it("are asked of the tab's engine, never of the nearest Convex provider", () => {
    render(<Probe />)
    expect(screen.getByTestId("rows")).toHaveTextContent("loading")
    act(() => {
      engine.state.value = {
        liquid: [{ _id: "1", assetId: "usdc", amount: 25_000, valueUsd: 24_994.98 }],
        lend: [],
        borrow: [],
        multiply: [{ state: "available", marketId: "eth-usdt", assetId: "eth", amount: 1, valueUsd: 1_500 }],
      }
      engine.listeners.forEach((listener) => listener())
    })
    expect(screen.getByTestId("rows")).toHaveTextContent("usdc:wallet|1")
    expect(engine.state.asked).toContain("sandbox-wallet")
    expect(nearest.useQuery).not.toHaveBeenCalled()
  })
})
