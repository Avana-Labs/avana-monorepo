import { renderHook } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

vi.mock("convex/react", () => ({
  useQuery: (_ref: unknown, args: unknown) => (args === "skip" ? undefined : []),
  useQueries: () => ({}),
}))
vi.mock("@/app/lib/convex/has-convex-client", () => ({ hasConvexClient: true }))

import { useBorrowHistory } from "../chart/use-borrow-history"
import { figuresScope } from "../use-portfolio-figures"
import { GUEST_WALLET_ID } from "@/app/lib/data/wallet/profiles"
import { useSteadyFigures } from "../use-steady-figures"

// Prod, 18 Dec (Sepolia, no wallet): the hero's net value, Supplied, Borrowed and Available stayed gray pills and the
// chart its loading wave. The guest's id ("guest-wallet") was waited on like a wallet's, and its skipped debt query
// read as "loading" for ever.
describe("the signed-out Portfolio", () => {
  it("shows a guest's $0 figures at once, never the loading frame", () => {
    const scope = figuresScope("sepolia", GUEST_WALLET_ID)
    expect(scope).toBeNull()
    const figures = { suppliedUsd: 0, borrowedUsd: 0, availableToBorrowUsd: 0 }
    const { result } = renderHook(() => useSteadyFigures(scope, figures, false))
    expect(result.current).toEqual(figures)
  })

  it("keeps a wallet's figures behind its loading frame until they settle", () => {
    expect(figuresScope("sepolia", "0x00000000000000000000000000000000000000aa")).toBe("sepolia:0x00000000000000000000000000000000000000aa")
  })

  it("has no Borrowed history to load for a guest: the chart is flat, not the loading wave", () => {
    const { result } = renderHook(() => useBorrowHistory(GUEST_WALLET_ID, String))
    expect(result.current.loading).toBe(false)
  })
})
