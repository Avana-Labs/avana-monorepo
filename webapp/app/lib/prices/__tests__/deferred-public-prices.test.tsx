import { act, cleanup, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { TokenPricesProvider, usePriceFor } from "../token-prices-context"
import type { LivePrices } from "../token-prices-context"

const pending = vi.hoisted(() => ({ start: undefined as (() => void) | undefined }))
vi.mock("@/app/lib/convex/has-convex-client", () => ({ hasConvexClient: true }))
vi.mock("@/app/lib/web3/schedule-idle", () => ({
  scheduleIdle: (callback: () => void) => {
    pending.start = callback
    return () => { pending.start = undefined }
  },
}))
vi.mock("../convex-token-prices", async () => {
  const { useEffect } = await import("react")
  return {
    default: ({ onChange, publicMarket }: {
      onChange: (live: LivePrices) => void
      publicMarket: boolean
    }) => {
      useEffect(() => {
        if (publicMarket) onChange({ map: { usdc: 0.99 }, status: undefined })
      }, [onChange, publicMarket])
      return null
    },
  }
})

function Price() {
  return <output>{usePriceFor()("USDC")}</output>
}

afterEach(cleanup)

it("keeps the server price visible until the public realtime subscriber starts", async () => {
  render(<TokenPricesProvider initialPrices={{ usdc: 1 }} publicMarket deferRealtime><Price /></TokenPricesProvider>)
  const price = screen.getByRole("status")
  expect(price).toHaveTextContent("1")

  act(() => window.dispatchEvent(new Event("load")))
  expect(pending.start).toBeTypeOf("function")
  await act(async () => pending.start?.())
  expect(await screen.findByText("0.99")).toBe(price)
})
