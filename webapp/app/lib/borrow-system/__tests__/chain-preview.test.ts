import { describe, expect, it } from "vitest"
import { previewBorrowOnChain, type BorrowPreviewDeps } from "../chain-preview"
import type { ChainBorrowRefs } from "../chain-refs"
import type { TransactionIntent } from "../contracts"
import { emptyBorrowSystemState } from "../market-hydration"
import { RAY } from "../model"

// Previews come from the Spoke's own account data and the LP vault, through the router call the executor would send
// (`planCurrentBorrowAction`).
const WALLET = "0x00000000000000000000000000000000000000aa"
const SPOKE = "0x00000000000000000000000000000000000000cc"
const PROXY = "0x00000000000000000000000000000000000000bb"
const ADAPTER = "0x00000000000000000000000000000000000000ad"
const VAULT = "0x00000000000000000000000000000000000000f1"
const USDC = "0x00000000000000000000000000000000000000e1"
const WAD = 10n ** 18n
const MAX_UINT = (1n << 256n) - 1n
/** USD 6 decimals to Aave value units (USD × 1e26). */
const value = (usd6: bigint) => usd6 * 10n ** 20n

const refs: ChainBorrowRefs = {
  wallet: WALLET,
  adapters: [{ chainId: 31337, integrationId: 1, aaveAdapter: ADAPTER, lpVault: VAULT, riskModule: VAULT }],
  accounts: [{ chainId: 31337, integrationId: 1, marketId: "3", spoke: SPOKE, proxy: PROXY, poolSlug: "weth-usdc" }],
  markets: [{ chainId: 31337, integrationId: 1, marketId: "3", spoke: SPOKE, poolSlug: "weth-usdc" }],
  debtReserves: [
    {
      chainId: 31337,
      spoke: SPOKE,
      reserveId: "1",
      asset: USDC,
      assetSlug: "usdc",
      decimals: 6,
      priceUsd8: "100000000",
    },
  ],
}

type Call = { functionName: string; address?: string; args?: readonly unknown[] }

/** $1,000 of collateral at the Spoke's 80% collateral factor, with `debtUsd6` drawn. */
function deps(debtUsd6 = 0n, calls: Call[] = []): BorrowPreviewDeps {
  const state = emptyBorrowSystemState(WALLET)
  state.markets["weth-usdc"] = {
    riskConfig: { collateralFactorWad: (75n * WAD) / 100n, liquidationThresholdWad: (75n * WAD) / 100n },
    snapshot: { lpTokenPriceUsd6: 1_000_000n },
  } as never
  return {
    refs: (wallet) => (wallet === WALLET ? refs : null),
    state: () => state,
    // No routers: the review lists no wallet prompts.
    routers: () => null,
    chain: () => ({
      latestBlockTimestamp: async () => 1_000n,
      readContract: async ({ functionName, address, args }: Call) => {
        calls.push({ functionName, address, args })
        if (functionName === "getUserAccountData") {
          return {
            totalCollateralValue: value(1_000_000_000n),
            totalDebtValueRay: value(debtUsd6) * RAY,
            healthFactor: debtUsd6 > 0n ? (800_000_000n * WAD) / debtUsd6 : MAX_UINT,
            avgCollateralFactor: (80n * WAD) / 100n,
          }
        }
        throw new Error(`unexpected read ${functionName}`)
      },
    }),
  }
}

const intent = (over: Partial<TransactionIntent>): TransactionIntent => ({
  id: "i",
  actionType: "borrow",
  walletId: WALLET,
  marketId: "weth-usdc",
  assetId: "usdc",
  amountUsd6: 100_000_000n,
  requestedAt: 0,
  simulated: false,
  ...over,
})

describe("previewBorrowOnChain", () => {
  it("previews a borrow from the Spoke's own account data, reading nothing else", async () => {
    const calls: Call[] = []
    const preview = await previewBorrowOnChain(deps(200_000_000n, calls), intent({ amountUsd6: 100_000_000n }))
    expect(preview.allowed).toBe(true)
    expect(preview.before).toMatchObject({
      collateralValueUsd6: 1_000_000_000n,
      totalBorrowedUsd6: 200_000_000n,
      borrowCapacityUsd6: 800_000_000n,
      availableBorrowCapacityUsd6: 600_000_000n,
      liquidationValueUsd6: 800_000_000n,
      healthFactorWad: 4n * WAD,
    })
    expect(preview.after).toMatchObject({ totalBorrowedUsd6: 300_000_000n, healthFactorWad: (800n * WAD) / 300n })
    expect(calls.map((c) => [c.functionName, c.address])).toEqual([["getUserAccountData", SPOKE]])
  })

  it("refuses a borrow past the borrowing power (a health factor of 1.00), with the account as it is", async () => {
    const preview = await previewBorrowOnChain(deps(200_000_000n), intent({ amountUsd6: 700_000_000n }))
    expect(preview.allowed).toBe(false)
    expect(preview.validationErrors).toEqual(["Exceeds available borrowing power."])
    expect(preview.before.availableBorrowCapacityUsd6).toBe(600_000_000n)
    expect(preview.after).toEqual(preview.before)
  })

  it("answers not allowed, with the reason, while the positions load and for a market without its deployment", async () => {
    const loading = await previewBorrowOnChain(
      deps(),
      intent({ walletId: "0x00000000000000000000000000000000000000ff" }),
    )
    expect(loading.validationErrors).toEqual(["Your positions are still loading."])

    const noDeployment = await previewBorrowOnChain(
      { ...deps(), refs: () => ({ ...refs, adapters: [] }) },
      intent({ amountUsd6: 100_000_000n }),
    )
    expect(noDeployment.allowed).toBe(false)
    expect(noDeployment.validationErrors).toEqual(["The market's deployment is unavailable."])
  })
})
