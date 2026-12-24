import { getAddress, type Address } from "viem"
import { describe, expect, it, vi } from "vitest"
import type { BorrowChain, BorrowWallet } from "@/app/lib/borrow-system/chain-execution"
import { executeLendOnChain } from "@/app/lib/lend-system/chain-execution"
import type { LendHubAssetRef } from "@/app/lib/lend-system/chain-lend-refs"
import { emptyLendSystemState } from "@/app/lib/lend-system/market-hydration"
import { intentAsActivityRow, mergeInFlightIntents } from "@/app/lib/activity/intent-rows"
import { DEFAULT_FEE_RULES } from "@/convex/lib/fees"

// X89 on a chain (Ethereum Sepolia): a reload while a deposit is "Processing…" (sent, not mined). The page's own state
// is gone, but the hash was told to services/convex (`intents.submit`) the moment the wallet sent it, and Activity reads
// it back (`intents.listForWallet`) as a pending Deposit row until the receipt lands.

const WALLET = getAddress("0x00000000000000000000000000000000000000c1")
const USDC = getAddress("0x00000000000000000000000000000000000000e1")
const SPOKE = getAddress("0x00000000000000000000000000000000000000a1")
const HASH = `0x${"ab".repeat(32)}` as const
const SIG = `0x${"11".repeat(32)}${"22".repeat(32)}1c` as const
const SEPOLIA = 11155111

const asset: LendHubAssetRef = {
  chainId: SEPOLIA,
  slug: "sepolia-ethereum-usdc",
  underlying: USDC,
  decimals: 6,
  priceUsd8: "100000000",
  lendReserves: [{ spoke: SPOKE, reserveId: "1" }],
}

describe("a chain deposit interrupted by a reload (X89)", () => {
  it("records the deposit's hash as soon as it is sent, before it is mined", async () => {
    const recordIntent = vi.fn(async () => {})
    let mined: ((receipt: { status: "success"; logs: [] }) => void) | null = null
    const chain: BorrowChain = {
      readContract: vi.fn(async ({ functionName, args }: { functionName: string; args?: readonly unknown[] }) => {
        if (functionName === "isPositionManager") return true
        if (functionName === "nonces") return 3n
        if (functionName === "allowance") return args?.[1] ? 2n ** 255n : 0n
        if (functionName === "getUserSuppliedAssets") return 0n
        throw new Error(`unexpected read ${functionName}`)
      }) as never,
      latestBlockTimestamp: async () => 1_000n,
      call: async () => ({ ok: true, data: "0x" }),
      // Not mined yet: the page reloads while this waits.
      waitForReceipt: () => new Promise((resolve) => (mined = resolve as never)),
    }
    const wallet: BorrowWallet = {
      account: WALLET,
      chainId: SEPOLIA,
      sendTransaction: async () => HASH,
      signTypedData: async () => SIG,
    }
    const deps = {
      hubAssets: () => [asset],
      chain: () => chain,
      wallet: async () => wallet,
      state: () => emptyLendSystemState(WALLET),
      routers: () => ({
        chainId: SEPOLIA,
        borrowRouter: getAddress("0x00000000000000000000000000000000000000b1") as Address,
        actionRouter: getAddress("0x00000000000000000000000000000000000000a9") as Address,
        permit2: getAddress("0x000000000022D473030F116dDEE9F6B43aC78BA3") as Address,
      }),
      rules: DEFAULT_FEE_RULES,
      now: () => 5,
      permit2Nonce: () => 7n,
      recordIntent,
    }
    const running = executeLendOnChain(deps, {
      id: "intent-1",
      actionType: "deposit",
      walletId: WALLET,
      marketId: asset.slug,
      requestedAt: 0,
      simulated: false,
      payload: { type: "deposit", walletId: WALLET, marketId: asset.slug, depositAmount: 1_000 },
    })
    await vi.waitFor(() => expect(mined).not.toBeNull())
    // Sent, not mined: the hash is already recorded, as a deposit ("supply").
    expect(recordIntent).toHaveBeenCalledWith({ chainId: SEPOLIA, wallet: WALLET, txHash: HASH, kind: "supply" })
    mined!({ status: "success", logs: [] })
    await running
  })

  it("after the reload, Activity shows that hash as a pending Deposit in Earn", () => {
    const { intentRows, pendingHashes } = mergeInFlightIntents(
      [{ chainId: SEPOLIA, txHash: HASH, kind: "supply", status: "pending", submittedAt: Date.UTC(2026, 11, 23, 12) }],
      // The page's own rows are gone with the reload, and the indexer has not seen the transaction.
      [],
    )
    expect(pendingHashes.has(HASH)).toBe(true)
    expect(intentRows).toHaveLength(1)
    expect(intentAsActivityRow(intentRows[0]!)).toMatchObject({ product: "lend", kind: "supply", status: "pending", txHash: HASH })
    // Once mined it reads Confirmed until the indexed row takes over; a revert reads Failed. Never lost, never doubled.
    expect(mergeInFlightIntents([{ chainId: SEPOLIA, txHash: HASH, kind: "supply", status: "included", submittedAt: 1 }], []).intentRows).toHaveLength(1)
    expect(mergeInFlightIntents([{ chainId: SEPOLIA, txHash: HASH, kind: "supply", status: "pending", submittedAt: 1 }], [{ txHash: HASH, kind: "supply" }]).intentRows).toEqual([])
  })
})
