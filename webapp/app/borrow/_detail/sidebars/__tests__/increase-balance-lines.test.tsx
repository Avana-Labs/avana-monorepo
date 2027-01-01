import { cleanup, render } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import type { UserCollateralPosition } from "@/app/lib/borrow-system/model"

const access = vi.hoisted(() => ({ value: "ready" as "ready" | "guest" }))

vi.mock("@/app/lib/transact-access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/transact-access")>()),
  useTransactAccess: () => access.value,
  useTransactAccessCta: () => ({ label: null, onClick: undefined }),
}))
vi.mock("@/app/lib/action-system/network-cost", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/action-system/network-cost")>()),
  useNetworkCostLabel: () => undefined,
}))
vi.mock("@/app/lib/borrow-system/chain-refs", () => ({
  adapterFor: () => null,
  chainBorrowRefs: () => null,
  requestBorrowPositionsRefresh: () => undefined,
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (text: string) => text }) }))

import { PledgedLiquidityIncrease } from "../PledgedLiquidityIncrease"

afterEach(cleanup)

const nft: UserCollateralPosition = {
  id: "nft",
  positionKey: `0x${"a1".padStart(64, "0")}`,
  marketId: "pool",
  collateralShares: 1n,
  principalTokenAmount: 1n,
  collateralEnabled: true,
}

function draw() {
  return render(
    <PledgedLiquidityIncrease
      wallet="0x00000000000000000000000000000000000000aa"
      marketId="pool"
      positions={[nft]}
      pairSymbols={["GHO", "USDC"]}
    />,
  )
}

it("reads \"—\" under both tokens for a wallet holding neither, never \"0.00\" under one", () => {
  access.value = "ready"
  const view = draw()
  expect(view.container.textContent?.match(/Balance: —/g)).toHaveLength(2)
  expect(view.container.textContent).not.toMatch(/Balance: 0/)
})

it("shows no balance line under either token to a guest", () => {
  access.value = "guest"
  const view = draw()
  expect(view.container.textContent).not.toContain("Balance")
})
