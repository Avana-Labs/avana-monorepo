import type { Address, Hex } from "viem"
import { describe, expect, it } from "vitest"
import { chainReceiptView, type ChainReceiptFacts } from "@/app/lib/transactions/chain-receipt-view"
import type { ResolvedAction, ResolvedAmount } from "@/app/lib/transactions/resolve-action"

const WALLET: Address = "0x7000000000000000000000000000000000000001"
const ROUTER: Address = "0x1000000000000000000000000000000000000002"
const token = (symbol: string, decimals: number, amount: bigint): ResolvedAmount => ({
  token: { address: "0x3000000000000000000000000000000000000001", symbol, decimals },
  amount,
})

const mined: ChainReceiptFacts = {
  hash: `0x${"ab".repeat(32)}` as Hex,
  status: "success",
  from: WALLET,
  to: ROUTER,
  blockNumber: 100n,
  timestampMs: 1_700_000_000_000,
  confirmations: 3,
  gasUsed: 21_000n,
  feeWei: 21_000n * 10n ** 9n,
}

function action(partial: Partial<ResolvedAction>): ResolvedAction {
  return { kind: "transaction", wallet: WALLET, amounts: [], market: null, fees: [], nft: null, ...partial }
}

const prices: Record<string, number> = { GHO: 1, USDC: 1, WETH: 3_000, ETH: 3_000 }
const view = (facts: ChainReceiptFacts, resolved: ResolvedAction | null, pendingKind?: ResolvedAction["kind"]) =>
  chainReceiptView({
    facts,
    action: resolved,
    pendingKind,
    priceOf: (symbol) => prices[symbol],
    formatUsd: (usd) => `$${usd.toFixed(2)}`,
  })

describe("chainReceiptView", () => {
  it("shows a borrow with the debt token's icon, its pool as the market and Avana's fee", () => {
    const { data, details } = view(
      mined,
      action({
        kind: "borrow",
        amounts: [token("GHO", 18, 2_000n * 10n ** 18n)],
        fees: [token("GHO", 18, 2n * 10n ** 18n)],
        market: { label: "WETH / USDC", pair: ["WETH", "USDC"], spoke: null },
      }),
    )
    expect(data).toMatchObject({
      tone: "confirmed",
      statusLabel: "Confirmed",
      title: "Borrow successful",
      symbol: "GHO",
      amountRowLabel: "Borrow",
      amountLabel: "2,000 GHO",
      amountUsd: 2_000,
      marketValue: "WETH / USDC",
      platformFeeUsd: 2,
      block: 100,
    })
    expect(data.pairSymbol).toBeUndefined()
    expect(details.map((row) => [row.id, row.value])).toEqual([
      ["confirmations", "3"],
      ["from", "0x7000…0001"],
      ["to", "0x1000…0002"],
      ["gas-used", "21,000"],
      ["network-fee", "0.000021 ETH ($0.06)"],
    ])
  })

  it("names a removal by its pool and values both tokens", () => {
    const { data } = view(
      mined,
      action({
        kind: "remove",
        amounts: [token("WETH", 18, 10n ** 18n), token("USDC", 6, 3_000_000_000n)],
        market: { label: "WETH / USDC", pair: ["WETH", "USDC"], spoke: null },
      }),
    )
    expect(data).toMatchObject({
      title: "Remove successful",
      symbol: "WETH",
      pairSymbol: "USDC",
      amountLabel: "1 WETH + 3,000 USDC",
      amountUsd: 6_000,
    })
  })

  it("shows a swap as sold and received, and an EthFlow order's minimum", () => {
    const swap = action({
      kind: "swap",
      amounts: [token("ETH", 18, 10n ** 18n), token("USDC", 6, 2_900_000_000n)],
      market: { label: "CoW Protocol", pair: null, spoke: null },
    })
    expect(view(mined, swap).data).toMatchObject({
      title: "Swap successful",
      description: "1 ETH swapped for 2,900 USDC",
      amountRowLabel: "Sold",
      amountLabel: "1 ETH",
      amountUsd: 3_000,
      rateLabel: "Received",
      rateValue: "2,900 USDC",
      marketValue: "CoW Protocol",
    })
    expect(view(mined, { ...swap, orderOnly: true }).data.rateLabel).toBe("Minimum received")
  })

  it("shows a pending transaction by its calldata's action, without block facts", () => {
    const pending: ChainReceiptFacts = {
      ...mined,
      status: "pending",
      blockNumber: null,
      timestampMs: null,
      confirmations: null,
      gasUsed: null,
      feeWei: null,
    }
    const { data, details } = view(pending, null, "deposit")
    expect(data).toMatchObject({
      tone: "pending",
      statusLabel: "Pending",
      title: "Deposit",
      description: "Waiting for this transaction to be included in a block.",
      block: null,
      amountUsd: null,
    })
    expect(details.map((row) => row.id)).toEqual(["from", "to"])
  })

  it("marks a reverted transaction failed", () => {
    const { data } = view({ ...mined, status: "reverted" }, action({ kind: "repay" }))
    expect(data).toMatchObject({ tone: "failed", statusLabel: "Failed", title: "Repay", description: "The transaction reverted." })
  })

  it("leaves the value out when a token has no price, rather than understating it", () => {
    const { data } = view(mined, action({ kind: "deposit", amounts: [token("MYSTERY", 18, 10n ** 18n)] }))
    expect(data.amountUsd).toBeNull()
    expect(data.amountLabel).toBe("1 MYSTERY")
  })

  // A6 (3 Dec 2026): every fee claim reads "Collect fees"; Umbrella's reward claim keeps "Claim" (decision 10).
  it("names an LP fee claim Collect fees, by its pool, and keeps Umbrella's Claim", () => {
    const pool = { label: "WETH / USDC", pair: ["WETH", "USDC"] as [string, string], spoke: null }
    const fees = view(
      mined,
      action({ kind: "collect-fees", amounts: [token("WETH", 18, 10n ** 17n), token("USDC", 6, 300_000_000n)], market: pool }),
    )
    expect(fees.data.title).toBe("Collect fees successful")
    expect(view({ ...mined, blockNumber: null }, null, "collect-fees").data.title).toBe("Collect fees")

    const rewards = view(
      mined,
      action({ kind: "claim", amounts: [token("GHO", 18, 10n ** 18n), token("USDC", 6, 1_000_000n)], market: pool }),
    )
    expect(rewards.data.title).toBe("Claim successful")
  })
})
