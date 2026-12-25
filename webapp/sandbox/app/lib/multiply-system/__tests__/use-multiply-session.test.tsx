import { act, renderHook } from "@testing-library/react"
import { beforeEach, describe, expect, it } from "vitest"
import { buildMultiplySessionSeed } from "@sandbox/app/lib/multiply-system/demo-session"
import { writeMultiplySessionState } from "@sandbox/app/lib/multiply-system/storage"
import { buildMockMultiplySystemStateWithSeedPosition } from "@sandbox/app/lib/multiply-system/mock"
import { useMultiplySession } from "@sandbox/app/lib/multiply-system/use-multiply-session"

describe("useMultiplySession", () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  it("removes the legacy ghost position before a fresh-wallet multiply", async () => {
    const walletId = "demo-wallet"
    const seededState = buildMockMultiplySystemStateWithSeedPosition(walletId)
    const sessionSeed = buildMultiplySessionSeed(walletId)

    writeMultiplySessionState(walletId, seededState)

    const { result } = renderHook(() =>
      useMultiplySession({
        walletId,
        sessionSeed,
      }),
    )

    expect(Object.keys(result.current.state.positions)).toHaveLength(0)

    await act(async () => {
      const intent = result.current.createIntent({
        type: "multiply",
        walletId,
        marketId: "usdc-gho",
        collateralAmount: 500,
        selectedMultiplier: 2,
      })
      const preview = await result.current.previewTransaction(intent)
      expect(preview.allowed).toBe(true)
      await result.current.executeTransaction(intent)
    })

    expect(Object.keys(result.current.state.positions)).toHaveLength(1)
    expect(result.current.transactionHistory.length).toBeGreaterThan(0)
  })

  it("derives multiplierAfter from the transaction's position, not its tx id (issue #142)", () => {
    const walletId = "demo-wallet"
    const sessionSeed = buildMultiplySessionSeed(walletId)
    const { result } = renderHook(() => useMultiplySession({ walletId, sessionSeed, persistState: false }))

    act(() => {
      result.current.hydrateWalletData({
        positions: [
          {
            _id: "pos-1",
            product: "multiply",
            marketSlug: "eth-usdt",
            status: "open",
            collateralAmount: 500,
            collateralValueUsd: 1000,
            debtValueUsd: 500,
            multiplier: 2.5,
            openedAt: 1,
            lastUpdatedAt: 1,
          },
        ],
        transactions: [
          {
            _id: "tx-1",
            product: "multiply",
            kind: "multiply",
            status: "success",
            marketSlug: "eth-usdt",
            positionId: "pos-1",
            amountUsd: 500,
            syntheticTxHash: "sim_multiply_pos1",
            simulated: true,
            at: 1,
          },
        ],
      })
    })

    // The tx id ("tx-1") never equals the position id ("pos-1"); the prior code looked up
    // positions[tx._id] and always fell back to 1. Now it resolves via positionId.
    const item = result.current.transactionHistory.find((h) => h.hash === "sim_multiply_pos1")
    expect(item?.multiplierAfter).toBe(2.5)
  })

  it("derives the per-market open budget from the wallet's liquid holdings when no 'available' row exists (E1)", () => {
    const walletId = "demo-wallet"
    const sessionSeed = buildMultiplySessionSeed(walletId)
    const { result } = renderHook(() => useMultiplySession({ walletId, sessionSeed, persistState: false }))

    const marketId = "usdc-gho"
    const collateralSymbol = result.current.state.markets[marketId]!.collateralAsset.symbol

    act(() => {
      result.current.hydrateWalletData({
        positions: [],
        transactions: [],
        // No multiplyBalances "available" row for this market — the wallet simply holds
        // the collateral token liquid. Previously this left the bucket at 0 → "Max 0".
        multiplyBalances: [],
        balances: [{ symbol: collateralSymbol, valueUsd: 25_000 }],
      })
    })

    expect(result.current.state.walletBalancesUsd[walletId]?.[marketId]).toBe(25_000)
  })
})
