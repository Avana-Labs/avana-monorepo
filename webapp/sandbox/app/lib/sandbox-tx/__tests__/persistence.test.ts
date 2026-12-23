import { describe, expect, it } from "vitest"
import {
  borrowResultToRecordArgs,
  lendResultToRecordArgs,
  multiplyResultToRecordArgs,
  swapRecordToRecordSwapArgs,
} from "@sandbox/app/lib/sandbox-tx/persistence"
import type { MultiplySandboxActionResult } from "@sandbox/app/lib/multiply-system/contracts"
import type { SandboxActionResult } from "@sandbox/app/lib/borrow-system/contracts"
import type { LendSandboxActionResult } from "@sandbox/app/lib/lend-system/contracts"
import type { SwapTransactionRecord } from "@sandbox/app/lib/swap-system/transaction-adapter"

const WALLET = "0xabc0000000000000000000000000000000000001"

describe("lendResultToRecordArgs", () => {
  it("persists token interest as USD together with the active supply APY", () => {
    const result = {
      historyItem: {
        intentId: "intent-lend-1",
        marketId: "weth",
        positionId: "lend-1",
        kind: "deposit",
        amount: 1,
        simulated: true,
      },
      state: {
        markets: { weth: { assetPriceUsd: 2_000, totalApy: 0.05 } },
        positions: {
          "lend-1": {
            status: "active",
            marketId: "weth",
            suppliedValueUsd: 10_000,
            interestEarned: 0.5,
          },
        },
      },
    } as unknown as LendSandboxActionResult

    const args = lendResultToRecordArgs(result, WALLET)
    expect(args.amountUsd).toBe(2_000)
    // The review's 10 bps fee travels with it, so the ledger takes the fee shown (F2).
    expect(args.feeUsd).toBeCloseTo(2, 9)
    expect(args.position?.earnedUsd6).toBe("1000000000")
    expect(args.position?.supplyApyPct).toBe(5)
  })
})

/**
 * Build the minimal shape multiplyResultToRecordArgs actually reads: the history item and
 * the post-action positions map. A close deletes the position from state, so it is absent.
 */
function closeResult(overrides: { positions?: Record<string, unknown> } = {}): MultiplySandboxActionResult {
  return {
    historyItem: {
      id: "r1",
      intentId: "intent-close-1",
      walletId: WALLET,
      marketId: "eth-usdc-loop",
      positionId: "pos-1",
      kind: "close",
      status: "success",
      amountUsd: 1000,
      multiplierBefore: 2.2,
      multiplierAfter: 1,
      simulated: true,
      timestamp: 1,
      hash: "0xsimclose",
    },
    // Position was deleted by applyMultiplyAction('close').
    state: { positions: overrides.positions ?? {} },
  } as unknown as MultiplySandboxActionResult
}

function claimResult(rewardPositions: Array<{ id: string; claimableUsd6: bigint }>): SandboxActionResult {
  return {
    historyItem: {
      id: "rc1",
      intentId: "intent-claim-1",
      walletId: WALLET,
      marketId: undefined,
      assetId: undefined,
      kind: "claim",
      status: "success",
      requestedAmountUsd6: 0n,
      executedAmountUsd6: 0n,
      simulated: true,
      timestamp: 1,
      hash: "0xsimclaim",
    },
    state: {
      accounts: {
        [WALLET]: {
          rewardPositions: rewardPositions.map((position) => ({
            id: position.id,
            marketId: "m",
            claimableUsd6: position.claimableUsd6,
            earnedUsd6: position.claimableUsd6,
          })),
        },
      },
    },
  } as unknown as SandboxActionResult
}

describe("borrowResultToRecordArgs — claim persistence", () => {
  it("emits the post-claim remaining claimable per reward position", () => {
    const args = borrowResultToRecordArgs(
      claimResult([
        { id: "claim-eth-usdc", claimableUsd6: 0n }, // fully claimed
        { id: "claim-wbtc-weth", claimableUsd6: 50_000000n }, // partially claimed → $50 left
      ]),
      WALLET,
    )
    expect(args.kind).toBe("claim")
    expect(args.rewardClaims).toEqual([
      { rewardPositionId: "claim-eth-usdc", remainingUsd6: "0" },
      { rewardPositionId: "claim-wbtc-weth", remainingUsd6: "50000000" },
    ])
  })

  it("omits rewardClaims when the wallet has no reward positions", () => {
    const args = borrowResultToRecordArgs(claimResult([]), WALLET)
    expect(args.kind).toBe("claim")
    expect(args.rewardClaims).toBeUndefined()
  })
})

describe("borrowResultToRecordArgs — collateral persistence", () => {
  it("persists LP collateral in usd6 rather than 18-decimal token units", () => {
    const result = {
      historyItem: {
        intentId: "intent-remove-1",
        walletId: WALLET,
        marketId: "weth-usdc",
        kind: "withdraw",
        status: "success",
        requestedAmountUsd6: 250_000000n,
        executedAmountUsd6: 250_000000n,
        simulated: true,
        timestamp: 1,
      },
      preview: { after: { collateralValueUsd6: 750_000000n, totalBorrowedUsd6: 0n } },
      state: {
        accounts: {
          [WALLET]: {
            collateralPositions: [
              {
                id: "position-1",
                marketId: "weth-usdc",
                collateralShares: 5n * 10n ** 18n,
                principalTokenAmount: 5n * 10n ** 18n,
                collateralEnabled: true,
              },
            ],
            debtPositions: [],
          },
        },
        markets: {
          "weth-usdc": {
            snapshot: { supplyIndexRay: 10n ** 27n, lpTokenPriceUsd6: 150_000000n },
          },
        },
      },
    } as unknown as SandboxActionResult

    const args = borrowResultToRecordArgs(result, WALLET)
    expect(args.position?.collateral?.[0]?.collateralValueUsd6).toBe("750000000")
  })

  it("stores this market's collateral on the position, not the whole wallet's (SQ1)", () => {
    const result = {
      historyItem: {
        intentId: "intent-pledge-1",
        walletId: WALLET,
        marketId: "wbtc-weth",
        kind: "deposit",
        status: "success",
        requestedAmountUsd6: 10_000_000000n,
        executedAmountUsd6: 10_000_000000n,
        simulated: true,
        timestamp: 1,
      },
      // The preview is wallet-wide: this pledge plus $50,000 pledged in another pool.
      preview: { after: { collateralValueUsd6: 60_000_000000n, totalBorrowedUsd6: 0n } },
      state: {
        accounts: {
          [WALLET]: {
            collateralPositions: [
              {
                id: "c-1",
                marketId: "wbtc-weth",
                collateralShares: 10n * 10n ** 18n,
                principalTokenAmount: 10n * 10n ** 18n,
                collateralEnabled: true,
              },
              {
                id: "c-2",
                marketId: "weth-usdc",
                collateralShares: 100n * 10n ** 18n,
                principalTokenAmount: 100n * 10n ** 18n,
                collateralEnabled: true,
              },
            ],
            debtPositions: [],
          },
        },
        markets: {
          "wbtc-weth": { snapshot: { supplyIndexRay: 10n ** 27n, lpTokenPriceUsd6: 1_000_000000n } },
          "weth-usdc": { snapshot: { supplyIndexRay: 10n ** 27n, lpTokenPriceUsd6: 500_000000n } },
        },
      },
    } as unknown as SandboxActionResult

    const args = borrowResultToRecordArgs(result, WALLET)
    expect(args.position?.collateral).toHaveLength(1)
    expect(args.position?.collateralValueUsd6).toBe("10000000000")
  })

  // SQ6 / SQ7: the server sums debtValueUsd6 per position, so each position carries only its own market's debt; a
  // wider total (the preview's) counted one debt once per pool and inflated total debt and health.
  it("stores this market's debt on the position, not another scope's", () => {
    const debt = (id: string, marketId: string, usd: bigint) => ({
      id,
      assetId: "uni-v3-bluechip:usdc",
      baseAssetId: "usdc",
      spokeId: "uni-v3-bluechip",
      marketId,
      debtSharesUsd6: usd,
      debtIndexRay: 10n ** 27n,
      borrowRateWad: 0n,
      principalBorrowedUsd6: usd,
    })
    const result = {
      historyItem: {
        intentId: "intent-borrow-1",
        walletId: WALLET,
        marketId: "wbtc-usdc",
        kind: "borrow",
        status: "success",
        requestedAmountUsd6: 1_000_000000n,
        executedAmountUsd6: 1_000_000000n,
        simulated: true,
        timestamp: 1,
      },
      // A total across both pools of the Spoke: $1,000 here plus $4,000 drawn on the other pool.
      preview: { after: { collateralValueUsd6: 0n, totalBorrowedUsd6: 5_000_000000n } },
      state: {
        accounts: {
          [WALLET]: {
            collateralPositions: [],
            debtPositions: [debt("d-1", "wbtc-usdc", 1_000_000000n), debt("d-2", "weth-usdc", 4_000_000000n)],
          },
        },
        markets: {},
        assets: {},
      },
    } as unknown as SandboxActionResult

    const args = borrowResultToRecordArgs(result, WALLET)
    expect(args.position?.debt).toHaveLength(1)
    expect(args.position?.debtValueUsd6).toBe("1000000000")
  })
})

describe("multiplyResultToRecordArgs — close persistence (regression: C-1)", () => {
  it("emits an explicit closed position payload when a successful close deleted the position", () => {
    const args = multiplyResultToRecordArgs(closeResult(), WALLET)
    expect(args.kind).toBe("close")
    expect(args.marketSlug).toBe("eth-usdc-loop")
    // The whole point: without a position payload recordTransaction skips the close and the
    // server row resurrects as "open". It must be present and closed.
    expect(args.position).toBeDefined()
    expect(args.position?.status).toBe("closed")
    expect(args.position?.debtValueUsd).toBe(0)
    expect(args.position?.collateralValueUsd).toBe(0)
    expect(args.position?.multiplier).toBe(1)
    expect(args.position?.ltv).toBe(0)
  })

  it("does not synthesize a closed payload for a failed close (position untouched)", () => {
    const failed = closeResult({ positions: {} })
    failed.historyItem.status = "failed"
    const args = multiplyResultToRecordArgs(failed, WALLET)
    expect(args.position).toBeUndefined()
  })

  it("records a rejected action as failed, so its receipt never reads as a success", () => {
    const failed = closeResult({ positions: {} })
    failed.historyItem.status = "failed"
    expect(multiplyResultToRecordArgs(failed, WALLET).status).toBe("failed")
    // A success leaves the status to the server's default.
    expect(multiplyResultToRecordArgs(closeResult(), WALLET).status).toBeUndefined()
  })

  it("persists a fully-deleveraged 1x position as OPEN, matching local state (regression: M-6)", () => {
    // The engine keeps a 1x/$0 position after a full deleverage; persisting it as "closed"
    // (the old multiplier<=1 heuristic) made the dashboard and server disagree.
    const result = {
      historyItem: {
        id: "r2",
        intentId: "intent-deleverage-1",
        walletId: WALLET,
        marketId: "eth-usdc-loop",
        positionId: "pos-1",
        kind: "deleverage",
        status: "success",
        amountUsd: 500,
        multiplierBefore: 2.2,
        multiplierAfter: 1,
        simulated: true,
        timestamp: 1,
        hash: "0xsimdelever",
      },
      state: {
        positions: {
          "pos-1": {
            id: "pos-1",
            walletId: WALLET,
            marketId: "eth-usdc-loop",
            collateralAmount: 1,
            collateralValueUsd: 1000,
            debtValueUsd: 0,
            multiplier: 1,
            ltv: 0,
            healthFactor: "infinity",
            liquidationPrice: null,
            netApy: 3,
          },
        },
      },
    } as unknown as MultiplySandboxActionResult

    const args = multiplyResultToRecordArgs(result, WALLET)
    expect(args.position).toBeDefined()
    expect(args.position?.status).toBe("open")
    expect(args.position?.multiplier).toBe(1)
    // Per-transaction leverage is carried through so hydrated history shows 2.2x → 1x (M-7).
    expect(args.multiplierBefore).toBe(2.2)
    expect(args.multiplierAfter).toBe(1)
  })
})

describe("swapRecordToRecordSwapArgs", () => {
  const base: SwapTransactionRecord = {
    id: "swap-abc",
    walletId: WALLET,
    inputAssetId: "eth",
    outputAssetId: "usdc",
    inputAmount: 0.5,
    outputAmount: 967,
    minimumOutputAmount: 960,
    quoteId: "q1",
    provider: "Avana mock router",
    exchangeRate: 1934,
    priceImpactPct: 0.1,
    slippageBps: 50,
    networkFeeUsd: 0.24,
    route: ["ETH", "USDC"],
    status: "confirmed",
    createdAt: 1,
    swapTransactionHash: "0xswap",
  }

  it("maps a confirmed swap to recordSwap args with the input-leg USD value", () => {
    const args = swapRecordToRecordSwapArgs(base, WALLET)
    expect(args).not.toBeNull()
    // ETH baseline price is $1934 → 0.5 ETH = $967.
    expect(args).toMatchObject({
      intentId: "swap-abc",
      status: "success",
      inputSymbol: "ETH",
      outputSymbol: "USDC",
      inputAmount: 0.5,
      outputAmount: 967,
      amountUsd: 967,
      syntheticTxHash: "0xswap",
    })
  })

  it("maps failed/expired/rejected to a failed status", () => {
    for (const status of ["failed", "expired", "rejected"] as const) {
      expect(swapRecordToRecordSwapArgs({ ...base, status }, WALLET)?.status).toBe("failed")
    }
  })

  it("returns null for a non-terminal record (approval gate / in-flight)", () => {
    for (const status of ["approval_pending", "approval_confirmed", "swap_pending"] as const) {
      expect(swapRecordToRecordSwapArgs({ ...base, status }, WALLET)).toBeNull()
    }
  })
})
