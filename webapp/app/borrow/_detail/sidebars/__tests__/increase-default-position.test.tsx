import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import type { UserCollateralPosition } from "@/app/lib/borrow-system/model"

vi.mock("@/app/lib/transact-access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/transact-access")>()),
  useTransactAccess: () => "ready",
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

it("C15 opens Increase on the wallet's largest pledged NFT, picked by its value, never its id", () => {
  const view = render(
    <PledgedLiquidityIncrease
      wallet="0x00000000000000000000000000000000000000aa"
      marketId="pool"
      positions={[large, small]}
      valuesUsd={{ [large.id]: 20_000, [small.id]: 5_000 }}
      pairSymbols={["USDC", "USDT"]}
    />,
  )
  const radios = screen.getAllByRole("radio")
  expect(radios.map((r) => r.getAttribute("aria-checked"))).toEqual(["true", "false"])
  expect(view.container.textContent).not.toMatch(/a1b2c3|d4e5f6/)
  // Two token cards, one per side of the pair.
  expect(screen.getAllByRole("textbox")).toHaveLength(2)

  // A picked NFT stays picked; one that leaves the wallet gives way to the largest again.
  fireEvent.click(radios[1]!)
  expect(screen.getAllByRole("radio")[1]).toHaveAttribute("aria-checked", "true")
  view.rerender(
    <PledgedLiquidityIncrease wallet="0x00000000000000000000000000000000000000aa" marketId="pool" positions={[large]} pairSymbols={["USDC", "USDT"]} />,
  )
  expect(screen.queryAllByRole("radio")).toHaveLength(0)
})
