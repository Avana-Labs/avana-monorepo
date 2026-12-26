import { parseAbi, parseEventLogs, type Address, type Log } from "viem"

const ERC20_TRANSFER = parseAbi(["event Transfer(address indexed from, address indexed to, uint256 value)"])
const ROUTER_FEE_PAID = parseAbi([
  "event FeePaid(address indexed wallet, bytes4 indexed action, address indexed token, uint256 amount, address recipient)",
])

const lower = (value: string) => value.toLowerCase()

/** The transaction's ERC-20 transfers to (`in`) or from (`out`) `wallet`, summed by token (NFT transfers left out). */
function walletTransfers(logs: readonly Log[], wallet: Address, direction: "in" | "out"): Map<string, bigint> {
  const sums = new Map<string, bigint>()
  // An ERC-721 Transfer indexes its token id as a fourth topic: only three-topic transfers are ERC-20.
  const erc20 = logs.filter((log) => log.topics.length === 3)
  for (const event of parseEventLogs({ abi: ERC20_TRANSFER, logs: erc20 as Log[], strict: false })) {
    if (event.eventName !== "Transfer") continue
    const party = direction === "in" ? event.args.to : event.args.from
    if (!party || lower(party) !== lower(wallet)) continue
    const token = lower(event.address)
    sums.set(token, (sums.get(token) ?? 0n) + (event.args.value ?? 0n))
  }
  return sums
}

/** What the transaction's ERC-20 transfers sent to `wallet`, summed by token (NFT transfers left out). */
export function tokensReceived(logs: readonly Log[], wallet: Address): { token: string; amount: bigint }[] {
  return [...walletTransfers(logs, wallet, "in")].filter(([, amount]) => amount > 0n).map(([token, amount]) => ({ token, amount }))
}

/** The fee the routers' `FeePaid` events charged `wallet` in `token`; null when the logs hold none. */
function feePaid(logs: readonly Log[], wallet: Address, token: Address): bigint | null {
  let total: bigint | null = null
  for (const event of parseEventLogs({ abi: ROUTER_FEE_PAID, logs: logs as Log[], strict: false })) {
    if (event.eventName !== "FeePaid") continue
    if (!event.args.wallet || lower(event.args.wallet) !== lower(wallet)) continue
    if (!event.args.token || lower(event.args.token) !== lower(token)) continue
    total = (total ?? 0n) + (event.args.amount ?? 0n)
  }
  return total
}

/**
 * The amount of `token` an action moved, from its transaction's transfers: what left the wallet, less what came back
 * to it in the same token (a full repay's unused buffer) and the fee that went with it (a deposit, a repay, a stake),
 * or what reached the wallet plus the fee kept from it (a withdrawal, a borrow, an unstake), so it reads as the
 * review's amount. The fee is the one the router's `FeePaid` logged, else `fee`. Null when the logs hold no such
 * transfer.
 */
export function executedTokenAmount(args: {
  logs: readonly Log[]
  wallet: Address
  token: Address
  direction: "in" | "out"
  fee?: bigint
}): bigint | null {
  const token = lower(args.token)
  const moved = walletTransfers(args.logs, args.wallet, args.direction).get(token)
  if (moved === undefined || moved <= 0n) return null
  const fee = feePaid(args.logs, args.wallet, args.token) ?? args.fee ?? 0n
  const amount =
    args.direction === "out" ? moved - (walletTransfers(args.logs, args.wallet, "in").get(token) ?? 0n) - fee : moved + fee
  return amount > 0n ? amount : null
}
