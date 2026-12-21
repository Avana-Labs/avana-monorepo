import { formatUnits, type Address, type Hex } from "viem"
import type { TransactionReceiptData } from "@/app/components/action-page/transaction-receipt"
import { formatTokenAmount } from "@/app/lib/format"
import { networkCostText } from "@/app/lib/action-system/network-cost-text"
import { walletFlowUi, type WalletFlow } from "@/app/lib/action-system/wallet-flow"
import type { ReceiptActionKind } from "./decode-action"
import type { ResolvedAction, ResolvedAmount } from "./resolve-action"

/**
 * The chain-mode receipt in the one receipt every action ends on (`ActionSuccessStage`, compact): "<Verb> successful",
 * the action's token (a pool's two), its amount and, for a swap, what it received, and the hash. The transaction's own
 * facts (confirmations, addresses, gas) are one click away on the block explorer.
 */

/** What the chain says about the transaction itself, whatever it did. */
export type ChainReceiptFacts = {
  hash: Hex
  status: "pending" | "success" | "reverted"
  from: Address
  to: Address | null
  blockNumber: bigint | null
  /** Epoch ms of the block that mined it. */
  timestampMs: number | null
  confirmations: number | null
  gasUsed: bigint | null
  /** Wei paid for gas: gas used times the effective gas price. */
  feeWei: bigint | null
}

/** The verb each action shows; existing locale keys, so the amount row translates. */
const VERB: Readonly<Record<ReceiptActionKind, string>> = {
  deposit: "Deposit",
  withdraw: "Withdraw",
  borrow: "Borrow",
  repay: "Repay",
  pledge: "Pledge",
  "add-liquidity": "Add liquidity",
  remove: "Remove",
  loop: "Loop",
  deleverage: "Deleverage",
  close: "Close",
  swap: "Swap",
  stake: "Stake",
  cooldown: "Cooldown",
  unstake: "Unstake",
  // Umbrella's reward claim keeps "Claim"; an LP fee claim reads "Collect fees" (empty-states spec, decision 10).
  claim: "Claim",
  "collect-fees": "Collect fees",
  transaction: "Transaction",
}

const tokensOf = ({ token, amount }: ResolvedAmount) => Number(formatUnits(amount, token.decimals))
const labelOf = (entry: ResolvedAmount) => formatTokenAmount(tokensOf(entry), entry.token.symbol)

/** USD of `entries`, or null when one of them has no price (a partial sum would understate it). */
function usdOf(entries: readonly ResolvedAmount[], priceOf: (symbol: string) => number | undefined): number | null {
  let total = 0
  for (const entry of entries) {
    const price = priceOf(entry.token.symbol)
    if (price === undefined) return null
    total += tokensOf(entry) * price
  }
  return total
}

/** What the action moved in and out of the wallet, for the "You sent" and "You received" rows. */
function flowOf(action: ResolvedAction, pair: readonly [string, string] | null): WalletFlow {
  const figures = (entries: readonly ResolvedAmount[]) =>
    entries.map((entry) => ({ symbol: entry.token.symbol, amount: tokensOf(entry), usd: 0 }))
  const lp = pair ? `${pair[0]} / ${pair[1]}` : null
  const fees = figures(action.fees)
  switch (action.kind) {
    case "deposit":
    case "repay":
    case "stake":
      return { sends: figures(action.amounts), fees }
    case "withdraw":
    case "borrow":
    case "unstake":
    case "claim":
    case "collect-fees":
      return { receives: figures(action.amounts), fees }
    case "pledge":
      return { lpSent: lp, fees }
    case "remove":
      // A whole position comes back as the LP it was, a part of it as the pool's tokens.
      return action.nft ? { lpReceived: lp, fees } : { receives: figures(action.amounts), fees }
    case "close":
      return { lpReceived: lp, fees }
    default:
      return { fees }
  }
}

export function chainReceiptView(input: {
  facts: ChainReceiptFacts
  /** Null while the transaction is pending, or when its action is not known yet. */
  action: ResolvedAction | null
  /** The kind named from the calldata while the logs are not there yet (a pending transaction). */
  pendingKind?: ReceiptActionKind
  priceOf: (symbol: string) => number | undefined
}): TransactionReceiptData {
  const { facts, action, priceOf } = input
  const kind = action?.kind ?? input.pendingKind ?? "transaction"
  const verb = VERB[kind]
  const amounts = action?.amounts ?? []
  const [first, second] = amounts
  const pair = action?.market?.pair ?? null
  const swap = kind === "swap" && first && second
  // The LP itself is what a pledge, an LP change or an LP fee claim moved: its pair names and pictures it. A borrow,
  // repay or loop on the same market moved the debt token, which the market row already places in its pool.
  const showsPair =
    pair !== null &&
    (kind === "pledge" || kind === "add-liquidity" || kind === "remove" || (kind === "collect-fees" && amounts.length === 2))

  // A confirmed action reads as the swap page's receipt (#8): "Swap successful", "50 GHO swapped for 49.96 USDT".
  const confirmed = action !== null && facts.status !== "pending" && facts.status !== "reverted" && kind !== "transaction"
  let title = verb
  if (confirmed) title = `${verb} successful`
  else if (swap) title = `Swap ${first.token.symbol} for ${second.token.symbol}`
  else if (showsPair) title = `${verb} ${pair[0]} / ${pair[1]}`
  else if (first) title = `${verb} ${first.token.symbol}`

  // A swap's value is what it sold; a two-token LP amount is worth both tokens.
  const valued = swap ? [first] : amounts
  let amountRowLabel = swap ? "Sold" : verb
  const lpBack = kind === "remove" && action?.nft && pair
  let amountLabel = swap ? labelOf(first) : lpBack ? `${pair[0]} / ${pair[1]} LP` : amounts.map(labelOf).join(" + ")
  if (!amountLabel && action?.nft) {
    amountRowLabel = "Position"
    amountLabel = `#${action.nft.tokenId}`
  }

  const flow = action && !swap ? walletFlowUi(flowOf(action, pair)) : null
  const ethUsd = priceOf("ETH")

  return {
    tone: facts.status === "pending" ? "pending" : facts.status === "reverted" ? "failed" : "confirmed",
    statusLabel: facts.status === "pending" ? "Pending" : facts.status === "reverted" ? "Failed" : "Confirmed",
    title,
    description:
      facts.status === "pending"
        ? "Waiting for this transaction to be included in a block."
        : facts.status === "reverted"
          ? "The transaction reverted."
          : null,
    symbol: showsPair ? pair[0] : (first?.token.symbol ?? ""),
    ...(showsPair ? { pairSymbol: pair[1] } : {}),
    amountRowLabel,
    ...(amountLabel ? { amountLabel } : {}),
    amountUsd: valued.length ? usdOf(valued, priceOf) : null,
    rateLabel: swap ? (action?.orderOnly ? "Minimum received" : "Received") : null,
    rateValue: swap ? labelOf(second) : null,
    marketValue: action?.market?.label ?? null,
    platformFeeUsd: action?.fees.length ? usdOf(action.fees, priceOf) : null,
    ...(flow?.platformFeeTokens ? { platformFeeTokens: flow.platformFeeTokens } : {}),
    ...(flow?.walletSends ? { walletSends: flow.walletSends } : {}),
    ...(flow?.walletReceives ? { walletReceives: flow.walletReceives } : {}),
    networkCostLabel:
      facts.feeWei !== null && ethUsd !== undefined ? networkCostText(Number(facts.feeWei) / 1e18, ethUsd) : null,
    block: facts.blockNumber === null ? null : Number(facts.blockNumber),
    dateMs: facts.timestampMs,
    hash: facts.hash,
    compact: true,
  }
}
