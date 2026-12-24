import { describe, expect, it } from "vitest"
import { maxFillAmount } from "@/app/lib/action-system/amount-input"
import { formatQuoteAmount } from "@/app/lib/format"
import { sandboxSoldText } from "@/app/lib/swap-system/eligibility"
import {
  NATIVE_GAS_RESERVE_ETH,
  getMaxSwapInputAmount,
  getMaxSwapInputText,
  getSwapEligibility,
  swapQuoteAmount,
  validateSwapInputAmount,
  type SwapContext,
  type UserAssetBalance,
} from "@/app/lib/swap-system"

const context: SwapContext = {
  originProduct: "wallet",
  chainId: 1,
  outputAssetId: "usdc",
}

function balance(partial: Partial<UserAssetBalance> & Pick<UserAssetBalance, "assetId" | "amount">): UserAssetBalance {
  return {
    id: `${partial.assetId}-${partial.sourceType ?? "wallet"}`,
    walletId: "demo-wallet",
    sourceType: "wallet",
    ...partial,
  }
}

describe("swap eligibility", () => {
  it("allows supported wallet-held assets", () => {
    expect(getSwapEligibility(balance({ assetId: "eth", amount: 1 }), context)).toEqual({
      eligible: true,
      availableAmount: 1,
    })
  })

  it("rejects lend-deposited balances", () => {
    expect(
      getSwapEligibility(balance({ assetId: "usdc", amount: 100, sourceType: "lend_deposited" }), {
        ...context,
        outputAssetId: "eth",
      }),
    ).toEqual({ eligible: false, availableAmount: 0, reason: "ineligible_deposited" })
  })

  it("rejects LP tokens from wallet, pledged borrow collateral, and unpledged borrow collateral", () => {
    for (const sourceType of ["wallet", "borrow_collateral_pledged", "borrow_collateral_unpledged"] as const) {
      expect(getSwapEligibility(balance({ assetId: "eth-usdc-lp", amount: 3, sourceType }), context)).toEqual({
        eligible: false,
        availableAmount: 0,
        reason: "ineligible_lp_token",
      })
    }
  })

  it("rejects protocol-locked and unsupported assets", () => {
    expect(getSwapEligibility(balance({ assetId: "gho", amount: 10, sourceType: "protocol_locked" }), context)).toEqual(
      {
        eligible: false,
        availableAmount: 0,
        reason: "ineligible_protocol_locked",
      },
    )
    expect(getSwapEligibility(balance({ assetId: "not-real", amount: 10 }), context)).toEqual({
      eligible: false,
      availableAmount: 0,
      reason: "unsupported_asset",
    })
  })

  it("rejects same-asset and zero-balance inputs", () => {
    expect(getSwapEligibility(balance({ assetId: "usdc", amount: 10 }), context)).toEqual({
      eligible: false,
      availableAmount: 10,
      reason: "same_asset",
    })
    expect(getSwapEligibility(balance({ assetId: "eth", amount: 0 }), context)).toEqual({
      eligible: false,
      availableAmount: 0,
      reason: "insufficient_balance",
    })
  })
})

describe("swap amount validation", () => {
  it.each(["", "0", "-1", "abc", "1e3"])("rejects invalid amount input %s", (amountText) => {
    expect(
      validateSwapInputAmount({ amountText, balance: balance({ assetId: "eth", amount: 1 }), context }),
    ).toMatchObject({
      valid: false,
      reason: "invalid_amount",
    })
  })

  it("caps Max to the native token balance minus gas reserve", () => {
    const input = balance({ assetId: "eth", amount: 1 })

    expect(getMaxSwapInputAmount(input, context)).toBe(1 - NATIVE_GAS_RESERVE_ETH)
    expect(validateSwapInputAmount({ amountText: "0.999", balance: input, context })).toMatchObject({
      valid: false,
      reason: "insufficient_native_gas",
    })
  })

  it("takes the gas reserve off in base units, so Max fills the exact rest", () => {
    // In floats 0.009 − 0.002 is 0.006999999999999999: Max filled "0.006999" and "0.007" failed the gas check.
    const input = balance({ assetId: "eth", amount: 0.009 })
    expect(getMaxSwapInputAmount(input, context)).toBe(0.007)
    expect(maxFillAmount(getMaxSwapInputText(input, context), 6)).toBe("0.007")
    expect(validateSwapInputAmount({ amountText: "0.007", balance: input, context })).toMatchObject({ valid: true })
    // A balance inside the reserve leaves nothing to sell.
    expect(getMaxSwapInputText(balance({ assetId: "eth", amount: 0.0015 }), context)).toBe("0")
  })

  it("fills Max from the row's chain text, never a number rounded above it", () => {
    // 1999.999999999999999999 GHO reads as the number 2000; Max from the number filled "2000", a wei over the wallet.
    const input = balance({ assetId: "gho", amount: 2000, exactAmount: "1999.999999999999999999" })
    expect(getMaxSwapInputText(input, context)).toBe("1999.999999999999999999")
    expect(maxFillAmount(getMaxSwapInputText(input, context), 2)).toBe("1999.99")
    expect(validateSwapInputAmount({ amountText: "1999.99", balance: input, context })).toMatchObject({ valid: true })
    // ETH takes its reserve off the exact text.
    const eth = balance({ assetId: "eth", amount: 1, exactAmount: "1.000000000000000001" })
    expect(getMaxSwapInputText(eth, context)).toBe("0.998000000000000001")
  })

  it("uses only eligible wallet balance for Max", () => {
    expect(getMaxSwapInputAmount(balance({ assetId: "eth", amount: 3, sourceType: "protocol_locked" }), context)).toBe(
      0,
    )
  })

  it("rejects amounts below provider minimum, above maximum, and above eligible balance", () => {
    expect(
      validateSwapInputAmount({
        amountText: "0.1",
        balance: balance({ assetId: "usdc", amount: 100 }),
        context: { ...context, outputAssetId: "eth" },
      }),
    ).toMatchObject({
      valid: false,
      reason: "below_minimum",
    })
    expect(
      validateSwapInputAmount({
        amountText: "1000001",
        balance: balance({ assetId: "usdc", amount: 2_000_000 }),
        context: { ...context, outputAssetId: "eth" },
      }),
    ).toMatchObject({
      valid: false,
      reason: "above_maximum",
    })
    expect(
      validateSwapInputAmount({
        amountText: "101",
        balance: balance({ assetId: "usdc", amount: 100 }),
        context: { ...context, outputAssetId: "eth" },
      }),
    ).toMatchObject({
      valid: false,
      reason: "insufficient_balance",
    })
  })
})

describe("the amount to quote", () => {
  it("is the typed number as soon as it is positive, whatever the wallet holds", () => {
    expect(swapQuoteAmount("1")).toBe(1)
    expect(swapQuoteAmount(" .5 ")).toBe(0.5)
    expect(swapQuoteAmount("1000000")).toBe(1_000_000)
  })

  it("is null for nothing, zero or text that is not a number", () => {
    for (const text of ["", "0", "0.0", ".", "1.", "-1", "1e3", "abc"]) expect(swapQuoteAmount(text)).toBeNull()
  })
})

describe("what a Sandbox swap sells", () => {
  const gho = balance({ assetId: "gho", amount: 23_543.4999876 })

  it("is the exact balance when the field holds Max, though the field shows it short", () => {
    const shown = maxFillAmount(getMaxSwapInputText(gho, context), 2)
    expect(shown).toBe("23543.49")
    const sold = sandboxSoldText(shown, gho, context, 2)
    const validation = validateSwapInputAmount({ amountText: sold, balance: gho, context })
    expect(validation).toMatchObject({ valid: true, amount: gho.amount })
    expect(`${formatQuoteAmount(gho.amount)} GHO`).toBe("23,543.50 GHO")
  })

  it("is the typed amount otherwise", () => {
    expect(sandboxSoldText("100", gho, context, 2)).toBe("100")
    expect(sandboxSoldText("", gho, context, 2)).toBe("")
    expect(sandboxSoldText("0", balance({ assetId: "gho", amount: 0 }), context, 2)).toBe("0")
  })
})
