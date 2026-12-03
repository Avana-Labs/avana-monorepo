import { describe, expect, it } from "vitest"
import { borrowAssetForPool } from "@/app/lib/action-system/resolve-borrow-context"

// anvil-qa F-056 (2 Dec 2026): after picking USDC, switching the collateral to a market on another Spoke changed the
// asset to GHO without a word, the URL still said asset=usdc, and the executed borrow was GHO.
const state = {
  assets: {
    "spoke-a:usdc": { id: "spoke-a:usdc", baseAssetId: "usdc", symbol: "USDC", spokeId: "spoke-a" },
    "spoke-a:gho": { id: "spoke-a:gho", baseAssetId: "gho", symbol: "GHO", spokeId: "spoke-a" },
    "spoke-b:gho": { id: "spoke-b:gho", baseAssetId: "gho", symbol: "GHO", spokeId: "spoke-b" },
  },
  markets: {
    "v3-usdc-usdt": { spokeId: "spoke-a", relations: { supportedBorrowAssetIds: ["spoke-a:usdc", "spoke-a:gho"] } },
    "slipstream-usdc-usdt": { spokeId: "spoke-b", relations: { supportedBorrowAssetIds: ["spoke-b:gho"] } },
  },
} as never

describe("the borrow asset when the collateral changes", () => {
  it("asks for another asset instead of switching USDC to GHO when the new collateral cannot lend USDC", () => {
    expect(borrowAssetForPool(state, "spoke-a:usdc", "slipstream-usdc-usdt", "spoke-b:gho")).toEqual({
      assetId: "",
      unavailableSymbol: "USDC",
    })
  })

  it("keeps the same asset on the new collateral's Spoke when it lends it", () => {
    expect(borrowAssetForPool(state, "spoke-a:gho", "slipstream-usdc-usdt", "spoke-b:gho")).toEqual({
      assetId: "spoke-b:gho",
      unavailableSymbol: null,
    })
    expect(borrowAssetForPool(state, "spoke-a:usdc", "v3-usdc-usdt")).toEqual({
      assetId: "spoke-a:usdc",
      unavailableSymbol: null,
    })
  })

  it("starts on the market's first borrowable token only when nothing was chosen", () => {
    expect(borrowAssetForPool(state, "", "slipstream-usdc-usdt", "spoke-b:gho")).toEqual({
      assetId: "spoke-b:gho",
      unavailableSymbol: null,
    })
  })
})
