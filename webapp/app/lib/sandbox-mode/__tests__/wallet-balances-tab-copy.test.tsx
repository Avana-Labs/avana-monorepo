import { act, cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

// The tab's Sandbox engine, as `getSiweConvexClient` returns it on a Sandbox page: undefined until it has booted.
const engine = vi.hoisted(() => {
  const listeners = new Set<() => void>()
  const state = { value: undefined as unknown }
  return {
    state,
    listeners,
    client: {
      watchQuery: () => ({
        onUpdate: (callback: () => void) => {
          listeners.add(callback)
          return () => listeners.delete(callback)
        },
        localQueryResult: () => state.value,
      }),
    },
  }
})
vi.mock("@/app/lib/convex/siwe-convex-provider", () => ({ getSiweConvexClient: () => engine.client }))

import { useSandboxWalletBalances } from "../wallet-balances"

function Probe() {
  const rows = useSandboxWalletBalances("sandbox-wallet")
  return <div data-testid="rows">{rows === undefined ? "loading" : rows.map((row) => `${row.assetId}:${row.amount}`).join(",")}</div>
}

afterEach(() => {
  cleanup()
  engine.state.value = undefined
  engine.listeners.clear()
  window.sessionStorage.clear()
})

const answer = (amount: number) => ({ liquid: [{ _id: "1", assetId: "usdc", amount, valueUsd: amount }], lend: [], borrow: [], multiply: [] })

describe("the Sandbox wallet's balances on a reload", () => {
  it("paint the tab's last balances while the engine starts, then its own answer", () => {
    engine.state.value = answer(25_000)
    render(<Probe />)
    expect(screen.getByTestId("rows")).toHaveTextContent("usdc:25000")
    cleanup()

    engine.state.value = undefined
    render(<Probe />)
    expect(screen.getByTestId("rows")).toHaveTextContent("usdc:25000")
    act(() => {
      engine.state.value = answer(24_000)
      engine.listeners.forEach((listener) => listener())
    })
    expect(screen.getByTestId("rows")).toHaveTextContent("usdc:24000")
  })

  it("wait in a new tab", () => {
    render(<Probe />)
    expect(screen.getByTestId("rows")).toHaveTextContent("loading")
  })
})
