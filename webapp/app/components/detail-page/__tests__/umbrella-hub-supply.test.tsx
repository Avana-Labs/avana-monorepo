import { cleanup, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { TopHoldersSection, type TopHolder } from "../top-holders"
import { umbrellaHolder } from "../umbrella-hub-supply"

vi.mock("@/app/components/display-preferences", () => ({
  useOptionalLocaleDisplayPreferences: () => ({ currency: "USD", language: "EN" }),
}))

afterEach(cleanup)

const HUB = "0x00000000000000000000000000000000000000aa"
const key = { chainId: 11155111, hub: HUB, assetId: "3" }
const units = (tokens: number) => `${tokens}${"0".repeat(18)}`
// GHO on Sepolia (24 Dec): the Lend Spoke's holders, Umbrella's deficit offset and its stake.
const slices = [
  { ...key, kind: "lend", added: units(20_006_640) },
  { ...key, kind: "cdp", added: "0" },
  { ...key, kind: "other", added: units(25_004) },
  { ...key, kind: "other", added: units(251_449) },
]
const markets = [
  { id: "stake", symbol: "GHO", apyPct: 4, tvlUsd: 251_340, active: true, chainId: 11155111, hub: HUB.toUpperCase().replace("0X", "0x"), assetId: 3 },
]

describe("Umbrella among an asset's depositors", () => {
  it("holds what it supplies to the Hub outside the Lend Spoke, so the shares add up to the total", () => {
    const umbrella = umbrellaHolder({ slices, markets, decimals: 18, priceUsd: 1 })
    expect(umbrella).toMatchObject({ umbrella: true, amount: 276_453, valueUsd: 276_453 })

    const holders: TopHolder[] = [
      { address: `0x${"1".repeat(40)}`, amount: 20_006_640, valueUsd: 20_006_640, lastActivityAt: 1 },
      umbrella!,
    ]
    render(<TopHoldersSection variant="depositors" holders={holders} symbol="GHO" totalUsd={20_283_093} />)
    const [, first, second] = screen.getAllByRole("row")
    expect(first!.textContent).toContain("98.64%")
    expect(second!.textContent).toContain("1.36%")
    expect(within(second!).getByRole("link", { name: "Umbrella" })).toHaveAttribute("href", "/umbrella")
  })

  it("is left out where Umbrella covers nothing, before its read answers, and without a price", () => {
    expect(umbrellaHolder({ slices, markets: [], decimals: 18, priceUsd: 1 })).toBeNull()
    expect(umbrellaHolder({ slices, markets: [{ ...markets[0]!, assetId: 4 }], decimals: 18, priceUsd: 1 })).toBeNull()
    expect(umbrellaHolder({ slices: undefined, markets, decimals: 18, priceUsd: 1 })).toBeNull()
    expect(umbrellaHolder({ slices, markets, decimals: 18, priceUsd: null })).toBeNull()
  })
})
