import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import type { UserCollateralPosition } from "@/app/lib/borrow-system/model"

vi.mock("@/app/lib/transact-access", () => ({ useTransactAccess: () => "ready" }))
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

const nft = (id: string, key: string): UserCollateralPosition => ({
  id,
  positionKey: `0x${key.padStart(64, "0")}`,
  marketId: "pool",
  collateralShares: 1n,
  principalTokenAmount: 1n,
  collateralEnabled: true,
})

// The sidebar hands the NFTs over largest first (`useIncreasePositions`).
const large = nft("nft-large", "a1b2c3")
const small = nft("nft-small", "d4e5f6")

it("C15 opens Increase on the wallet's largest pledged NFT and shows each NFT's value", () => {
  const view = render(
    <PledgedLiquidityIncrease
      wallet="0x00000000000000000000000000000000000000aa"
      marketId="pool"
      positions={[large, small]}
      valuesUsd={{ [large.id]: 20_000, [small.id]: 5_000 }}
    />,
  )
  const select = screen.getByRole("combobox") as HTMLSelectElement
  expect(select.value).toBe(large.id)
  const options = Array.from(select.options).map((option) => option.textContent ?? "")
  expect(options[1]).toContain("…a1b2c3 · ")
  expect(options[2]).toContain("…d4e5f6 · ")

  // A picked NFT stays picked; one that leaves the wallet gives way to the largest again.
  fireEvent.change(select, { target: { value: small.id } })
  expect(select.value).toBe(small.id)
  view.rerender(
    <PledgedLiquidityIncrease wallet="0x00000000000000000000000000000000000000aa" marketId="pool" positions={[large]} />,
  )
  expect((screen.getByRole("combobox") as HTMLSelectElement).value).toBe(large.id)
})
