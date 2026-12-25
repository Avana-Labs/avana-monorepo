import { describe, expect, it } from "vitest"
import { mergeSameWalletRows, type HolderRowLike } from "../merge-holder-rows"

const WALLET = "0x3744Fd3B2d1E9e5Ec5Ea2b8B8c7A1C1f4E2Bd8DD"

function row(overrides: Partial<HolderRowLike>): HolderRowLike {
  return {
    address: WALLET,
    sharePct: 10,
    amount: "100.00",
    amountUsd: 100,
    lastActivityAt: 1_000,
    leverage: null,
    debtUsd: null,
    ...overrides,
  }
}

describe("mergeSameWalletRows", () => {
  it("lists a wallet written in two letter cases once, its position's leverage from both rows", () => {
    const merged = mergeSameWalletRows([
      row({ amount: "300.00", amountUsd: 300, sharePct: 30, leverage: 3, debtUsd: 200, lastActivityAt: 2_000 }),
      row({ address: WALLET.toLowerCase(), leverage: 1, debtUsd: 0 }),
    ])
    expect(merged).toHaveLength(1)
    expect(merged[0]).toMatchObject({
      address: WALLET,
      amount: "400",
      amountUsd: 400,
      sharePct: 40,
      lastActivityAt: 2_000,
      debtUsd: 200,
      leverage: 2,
    })
  })

  it("keeps rows with no leverage without one, and other wallets as they are", () => {
    const other = row({ address: "0x8a0F000000000000000000000000000000AEeA" })
    const merged = mergeSameWalletRows([row({}), row({ address: WALLET.toLowerCase() }), other])
    expect(merged).toHaveLength(2)
    expect(merged[0]).toMatchObject({ amountUsd: 200, leverage: null, debtUsd: null })
    expect(merged[1]).toBe(other)
  })
})
