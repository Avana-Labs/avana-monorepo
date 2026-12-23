import { formatUnits, type Address, type Hex } from "viem"
import type { TransactionReceiptData } from "@/app/components/action-page/transaction-receipt"
import { formatTokenAmount } from "@/app/lib/format"
import { networkCostText } from "@/app/lib/action-system/network-cost-text"
import { walletFlowUi, type WalletFlow } from "@/app/lib/action-system/wallet-flow"
import type { ReceiptActionKind } from "./decode-action"
import type { ResolvedAction, ResolvedAmount, ResolvedLeg } from "./resolve-action"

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
/** "240.07 USDC / USDT LP" for a market's vault-token credit, as the pool's Activity row reads it; else the token. */
const labelOf = (entry: ResolvedAmount, pair?: readonly [string, string] | null) =>
  formatTokenAmount(tokensOf(entry), entry.unit === "lp" ? (pair ? `${pair[0]} / ${pair[1]} LP` : "LP") : entry.token.symbol)
/** Amounts in a token, which carry a price; a vault-token credit has none of its own here. */
const priced = (entries: readonly ResolvedAmount[]) => entries.filter((entry) => entry.unit !== "lp")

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

const figures = (entries: readonly ResolvedAmount[]) =>
  priced(entries).map((entry) => ({ symbol: entry.token.symbol, amount: tokensOf(entry), usd: 0 }))

/** What one action moved in and out of the wallet, its fees aside. */
function legFlow(leg: Pick<ResolvedLeg, "kind" | "amounts" | "market" | "nft">): WalletFlow {
  const pair = leg.market?.pair ?? null
  const lp = pair ? `${pair[0]} / ${pair[1]}` : null
  switch (leg.kind) {
    case "deposit":
    case "repay":
    case "stake":
      return { sends: figures(leg.amounts) }
    case "withdraw":
    case "borrow":
    case "unstake":
    case "claim":
    case "collect-fees":
      return { receives: figures(leg.amounts) }
    case "pledge":
      return { lpSent: lp }
    case "remove":
      // A whole position comes back as the LP it was, a part of it as the pool's tokens.
      return leg.nft ? { lpReceived: lp } : { receives: figures(leg.amounts) }
    case "close":
      return { lpReceived: lp }
    default:
      return {}
  }
}

/**
 * What the transaction moved in and out of the wallet, for the "You sent" and "You received" rows: every action's,
 * a borrow that pledged first sends the LP and receives the debt token.
 */
function flowOf(action: ResolvedAction): WalletFlow {
  const flows = [legFlow(action), ...(action.legs ?? []).map(legFlow)]
  return {
    sends: flows.flatMap((flow) => flow.sends ?? []),
    receives: flows.flatMap((flow) => flow.receives ?? []),
    lpSent: flows.find((flow) => flow.lpSent)?.lpSent ?? null,
    lpReceived: flows.find((flow) => flow.lpReceived)?.lpReceived ?? null,
    fees: figures(action.fees),
  }
}

/** The row an action other than the main one adds: "Pledge · 240.07 USDC / USDT LP", "Borrow · 200.00 USDC". */
function legRow(leg: ResolvedLeg, index: number): { id: string; label: string; value: string } | null {
  const pair = leg.market?.pair ?? null
  const value = leg.amounts.length
    ? leg.amounts.map((entry) => labelOf(entry, pair)).join(" + ")
    : leg.nft
      ? pair
        ? `${pair[0]} / ${pair[1]} LP`
        : `#${leg.nft.tokenId}`
      : null
  return value ? { id: `leg-${index}`, label: VERB[leg.kind], value } : null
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
  const lpCredit = amounts.find((entry) => entry.unit === "lp")
  let amountLabel = swap
    ? labelOf(first)
    : lpBack && !lpCredit
      ? `${pair[0]} / ${pair[1]} LP`
      : amounts.map((entry) => labelOf(entry, pair)).join(" + ")
  if (!amountLabel && action?.nft) {
    amountRowLabel = "Position"
    amountLabel = `#${action.nft.tokenId}`
  }

  const flow = action && !swap ? walletFlowUi(flowOf(action)) : null
  const legRows = (action?.legs ?? []).flatMap((leg, index) => legRow(leg, index) ?? [])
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
    amountUsd: priced(valued).length ? usdOf(priced(valued), priceOf) : null,
    rateLabel: swap ? (action?.orderOnly ? "Minimum received" : "Received") : null,
    rateValue: swap ? labelOf(second) : null,
    marketValue: action?.market?.label ?? null,
    platformFeeUsd: action?.fees.length ? usdOf(action.fees, priceOf) : null,
    ...(flow?.platformFeeTokens ? { platformFeeTokens: flow.platformFeeTokens } : {}),
    ...(flow?.walletSends ? { walletSends: flow.walletSends } : {}),
    ...(flow?.walletReceives ? { walletReceives: flow.walletReceives } : {}),
    ...(legRows.length ? { receiptRows: legRows } : {}),
    networkCostLabel:
      facts.feeWei !== null && ethUsd !== undefined ? networkCostText(Number(facts.feeWei) / 1e18, ethUsd) : null,
    block: facts.blockNumber === null ? null : Number(facts.blockNumber),
    dateMs: facts.timestampMs,
    hash: facts.hash,
    compact: true,
  }
}
