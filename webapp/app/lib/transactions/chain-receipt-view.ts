import { formatUnits, type Address, type Hex } from "viem"
import type { TransactionReceiptData } from "@/app/components/action-page/transaction-receipt"
import { formatTokenAmount } from "@/app/lib/format"
import { networkCostText } from "@/app/lib/action-system/network-cost-text"
import { walletFlowUi, type WalletFlow } from "@/app/lib/action-system/wallet-flow"
import type { ReceiptActionKind } from "./decode-action"
import type { ResolvedAction, ResolvedAmount, ResolvedLeg } from "./resolve-action"

/** The chain-mode receipt in the one receipt every action ends on (`ActionSuccessStage`, compact): "<Verb> successful", the action's token (a pool's two), its amount and, for a swap, what it received, and the hash. */

export type ChainReceiptFacts = {
  hash: Hex
  status: "pending" | "success" | "reverted"
  from: Address
  to: Address | null
  blockNumber: bigint | null
  timestampMs: number | null
  confirmations: number | null
  gasUsed: bigint | null
  /** Wei paid for gas: gas used times the effective gas price. */
  feeWei: bigint | null
}

const VERB: Readonly<Record<ReceiptActionKind, string>> = {
  deposit: "Deposit",
  withdraw: "Withdraw",
  borrow: "Borrow",
  repay: "Repay",
  pledge: "Pledge",
  "add-liquidity": "Add liquidity",
  remove: "Remove",
  loop: "Leverage",
  deleverage: "Deleverage",
  close: "Close",
  swap: "Swap",
  stake: "Stake",
  cooldown: "Cooldown",
  unstake: "Unstake",
  claim: "Claim",
  "collect-fees": "Collect fees",
  transaction: "Transaction",
}

const tokensOf = ({ token, amount }: ResolvedAmount) => Number(formatUnits(amount, token.decimals))
const labelOf = (entry: ResolvedAmount, pair?: readonly [string, string] | null) =>
  formatTokenAmount(tokensOf(entry), entry.unit === "lp" ? (pair ? `${pair[0]} / ${pair[1]} LP` : "LP") : entry.token.symbol)
const priced = (entries: readonly ResolvedAmount[]) => entries.filter((entry) => entry.unit !== "lp")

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
      return leg.nft ? { lpReceived: lp } : { receives: figures(leg.amounts) }
    case "close":
      return { lpReceived: lp }
    default:
      return {}
  }
}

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
  const showsPair =
    pair !== null &&
    (kind === "pledge" || kind === "add-liquidity" || kind === "remove" || (kind === "collect-fees" && amounts.length === 2))

  const confirmed = action !== null && facts.status !== "pending" && facts.status !== "reverted" && kind !== "transaction"
  let title = verb
  if (confirmed) title = `${verb} successful`
  else if (swap) title = `Swap ${first.token.symbol} for ${second.token.symbol}`
  else if (showsPair) title = `${verb} ${pair[0]} / ${pair[1]}`
  else if (first) title = `${verb} ${first.token.symbol}`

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
