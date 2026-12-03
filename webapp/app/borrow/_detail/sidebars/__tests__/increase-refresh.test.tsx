import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { lazy, Suspense, useState, type ComponentType } from "react"
import { afterEach, expect, it, vi } from "vitest"
import type { PoolDetail } from "@/app/lib/borrow-detail"

const state = vi.hoisted(() => ({ positions: [{ id: "alice-position", marketId: "pool", positionKey: "0x1234" }] }))
vi.mock("@/app/lib/avana-session/avana-sessions-context", () => ({
  useOptionalAvanaSessions: () => ({}),
  useBorrowSessionContextOptional: () => ({
    state: { accounts: { alice: { collateralPositions: state.positions } } },
    collateralPools: [],
  }),
}))
vi.mock("@/app/lib/siwe/use-siwe-auth", () => ({ useSiweAuth: () => ({ authedWallet: "alice" }) }))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (text: string) => text }) }))
vi.mock("@/app/borrow/_detail/sidebars/PledgedLiquidityIncrease", () => ({
  PledgedLiquidityIncrease: () => {
    const [complete, setComplete] = useState(false)
    return <button onClick={() => setComplete(true)}>{complete ? "Liquidity increased." : "Complete increase"}</button>
  },
}))
vi.mock("next/dynamic", () => ({
  default: (load: () => Promise<ComponentType>) => {
    const Component = lazy(async () => ({ default: await load() }))
    return () => (
      <Suspense fallback={null}>
        <Component />
      </Suspense>
    )
  },
}))

import { PoolBorrowSidebar } from "../PoolBorrowSidebar"

afterEach(cleanup)

it("keeps the selected Increase panel and its receipt while positions refresh", async () => {
  const detail = {
    id: "pool",
    hero: { name: "USDC / USDT", venue: "Uniswap v3", visuals: [{}, {}] },
    row: {},
  } as PoolDetail
  const view = render(<PoolBorrowSidebar detail={detail} />)
  fireEvent.click(screen.getByRole("tab", { name: "Increase" }))
  fireEvent.click(await screen.findByRole("button", { name: "Complete increase" }))
  const previous = state.positions
  state.positions = []
  view.rerender(<PoolBorrowSidebar detail={detail} />)
  expect(screen.getByRole("button", { name: "Liquidity increased." })).toBeInTheDocument()
  state.positions = previous
  view.rerender(<PoolBorrowSidebar detail={detail} />)
  expect(screen.getByRole("button", { name: "Liquidity increased." })).toBeInTheDocument()
})
