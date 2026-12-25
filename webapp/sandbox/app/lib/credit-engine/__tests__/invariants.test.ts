import { describe, expect, it } from "vitest"
import { assertBorrowSystemInvariants } from "@sandbox/app/lib/credit-engine/invariants"
import { makeExampleBorrowSystemState } from "./fixtures"

describe("borrow-system invariants", () => {

  it("rejects unknown related assets", () => {
    const state = makeExampleBorrowSystemState()
    state.markets["uni-v3-bluechip-weth-usdc"]!.relations.supportedBorrowAssetIds.push("unknown-asset")

    expect(() => assertBorrowSystemInvariants(state)).toThrow("unknown asset")
  })
})
