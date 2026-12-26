import { hexToString, type Hex } from "viem"

/**
 * Why the chain refused a call, in words a user can act on. A simulated action carries the revert data somewhere in its
 * error's causes: the custom error's selector (contracts/src/interfaces, Aave V4's Hub and Spoke, Uniswap, OpenZeppelin)
 * or `Error(string)`. "Rejected by the chain" told nobody anything.
 */

export const REVERT_REASONS = {
  health: "This would leave your health factor below the market's minimum. Lower the amount.",
  balance: "Your wallet does not hold enough of a token this action pays with.",
  liquidity: "The market does not have enough to lend right now. Try a smaller amount.",
  borrowCap: "This market has reached its borrow limit. Try a smaller amount.",
  depositCap: "This market has reached its deposit limit. Try a smaller amount.",
  paused: "This market is paused right now.",
  frozen: "This market is frozen: it takes no new pledges or borrows. Repay and withdraw still work.",
  price: "The price moved too far for this size. Try a smaller amount.",
  priceFeed: "This market's price feed is not answering right now. Try again shortly.",
  notOwner: "This position is no longer yours to change here. Reload the page.",
  range: "This LP's range does not fit this market.",
  approval: "The wallet's approval did not go through. Try again.",
  noDebt: "This position has no debt to repay.",
  tooSmall: "The amount is too small.",
  expired: "The quote expired. Review it again.",
  setup: "This market is not set up for this action yet.",
} as const

/** The reason of an error nothing here names: what it means for the user, never "rejected by the chain". */
export const REVERT_UNKNOWN = "This would fail right now, so nothing was sent. Try a smaller amount or try again shortly."

/** The node did not answer (a timeout, a rate limit, a dropped connection): the call was never judged, so the amount is not the problem. */
export const REVERT_NETWORK = "The network is busy right now, so nothing was sent. Try again in a moment."

const TRANSPORT_NAMES = new Set(["HttpRequestError", "TimeoutError", "WebSocketRequestError", "SocketClosedError", "LimitExceededRpcError", "ResourceUnavailableRpcError"])
const TRANSPORT_CODES = new Set([-32005, -32002, 429])
const TRANSPORT_TEXT = /\b429\b|rate.?limit|too many requests|timed? ?out|timeout|failed to fetch|fetch failed|network ?error|ECONNRESET|ECONNREFUSED|socket hang up|service unavailable|bad gateway|gateway timeout/i

const BY_SELECTOR: Record<string, keyof typeof REVERT_REASONS> = {
  "0x851aedc1": "health", // HealthFactorBelowThreshold()
  "0xa771afc3": "health", // FinalLimits(uint256,uint256,uint256)
  "0xd2c7072e": "health", // HealthFactorDecreased(uint256,uint256)
  "0xe450d38c": "balance", // ERC20InsufficientBalance(address,uint256,uint256)
  "0xf4d678b8": "balance", // InsufficientBalance()
  "0xc730333f": "liquidity", // InsufficientLiquidity(uint256)
  "0x3ad30dd0": "borrowCap", // DrawCapExceeded(uint256)
  "0xde3fc6ae": "depositCap", // AddCapExceeded(uint256)
  "0xd37f5f1c": "paused", // ReservePaused()
  "0x6d305815": "frozen", // ReserveFrozen()
  "0xaac43c92": "paused", // ReserveNotBorrowable()
  "0xe86fa032": "paused", // SpokeNotActive()
  "0x9db9b355": "paused", // SpokeHalted()
  "0x5404ee68": "paused", // MarketNotActive(uint256)
  "0x39d35496": "price", // V3TooLittleReceived()
  "0x8b063d73": "price", // V4TooLittleReceived(uint256,uint256)
  "0x7b268179": "price", // InsufficientProceeds(uint256,uint256)
  "0x253bd7ef": "price", // SwapOutsideLimits()
  "0x652a3e54": "price", // BelowMinimum(uint256,uint256,uint256)
  "0x7c9c6e8f": "price", // PriceLimitAlreadyExceeded(uint160,uint160)
  "0x69bcaeba": "price", // SwapFailed(uint256,bytes)
  "0x59bfa365": "priceFeed", // InvalidOraclePrice(address)
  "0xf9632e86": "priceFeed", // InvalidPrice(uint256)
  "0x7f87d785": "priceFeed", // PriceAboveBound(uint256)
  "0x2ec6c724": "notOwner", // NotPositionOwner(bytes32,address)
  "0x7dae4213": "notOwner", // NotTokenOwner(bytes32)
  "0x310e27ae": "notOwner", // NotPledged(bytes32)
  "0xad0b0125": "notOwner", // AlreadyPledged(bytes32)
  "0x4c1288ec": "notOwner", // NotPositionAccount(bytes32,address)
  "0xeec5e759": "range", // NoMarketFits(bytes32,int24,int24)
  "0x2ddce71e": "range", // NotInsideBand(int24,int24,int24,int24)
  "0xa8e831d2": "range", // IneligibleRange(bytes32,uint256,int24,int24)
  "0x429b9785": "range", // UnexpectedLoopMarket(uint256,uint256)
  "0xfb8f41b2": "approval", // ERC20InsufficientAllowance(address,uint256,uint256)
  "0x177e802f": "approval", // ERC721InsufficientApproval(address,uint256)
  "0x623f7521": "approval", // PullMismatch()
  "0x450665bb": "noDebt", // NoDebt(address,uint256)
  "0x5459c77e": "noDebt", // NothingToRepay(address,uint256)
  "0x2c5211c6": "tooSmall", // InvalidAmount()
  "0x3fafeace": "tooSmall", // InvalidAmount(bytes32,uint256)
  "0x15324bb9": "tooSmall", // ZeroCredit(bytes32)
  "0x489aabb5": "setup", // NotDebtReserve(address,uint256)
  "0xeb91b3a5": "setup", // DebtReserveNotListed(address,uint256)
  "0x570c691b": "setup", // NotApprovedLoopHook(bytes32,address)
  "0x42bffc6a": "setup", // UnknownTarget(address,uint8)
  "0x1fe1bd1d": "setup", // NoAccount(address,uint256)
}

/** `Error(string)`: older tokens and position managers revert with text. */
const ERROR_STRING = "0x08c379a0"
const BY_TEXT: readonly [RegExp, keyof typeof REVERT_REASONS][] = [
  [/exceeds balance|insufficient balance|TRANSFER_FROM_FAILED|\bSTF\b/i, "balance"],
  [/allowance|not approved|NOT_AUTHORIZED/i, "approval"],
  [/too little received|slippage|Price slippage/i, "price"],
  [/deadline|expired|too old/i, "expired"],
]

/** The revert data of `error` or of one of its causes; null when it carries none. */
export function revertData(error: unknown): Hex | null {
  for (let e: unknown = error, depth = 0; e && depth < 8; e = (e as { cause?: unknown }).cause, depth++) {
    // `eth_call` errors carry the bytes in `data`; viem's simulateCalls in `raw`.
    for (const data of [(e as { data?: unknown }).data, (e as { raw?: unknown }).raw]) {
      if (typeof data === "string" && /^0x[0-9a-f]{8}/i.test(data)) return data.toLowerCase() as Hex
    }
    // An error that names the selector in its message only.
    const inMessage = /\b(0x[0-9a-f]{8})\b/i.exec(String((e as { message?: unknown }).message ?? ""))
    if (inMessage && BY_SELECTOR[inMessage[1]!.toLowerCase()]) return inMessage[1]!.toLowerCase() as Hex
  }
  return null
}

const byText = (text: string) => BY_TEXT.find(([match]) => match.test(text))?.[1] ?? null

/** Which reason refused the call; null when nothing here names it. */
export function revertKind(error: unknown): keyof typeof REVERT_REASONS | null {
  const data = revertData(error)
  if (data) {
    const known = BY_SELECTOR[data.slice(0, 10)]
    if (known) return known
    // `Error(string)`: the text sits after the selector, its offset and its length.
    if (data.startsWith(ERROR_STRING) && data.length > 138) return byText(hexToString(`0x${data.slice(138)}`))
  }
  for (let e: unknown = error, depth = 0; e && depth < 8; e = (e as { cause?: unknown }).cause, depth++) {
    const kind = byText(String((e as { message?: unknown }).message ?? ""))
    if (kind) return kind
  }
  return null
}

/** True when the node never answered the call (transport, timeout, rate limit) and it carries no revert of its own. */
export function isTransportError(error: unknown): boolean {
  if (!error || revertData(error)) return false
  for (let e: unknown = error, depth = 0; e && depth < 8; e = (e as { cause?: unknown }).cause, depth++) {
    const { name, status, code, message } = e as { name?: unknown; status?: unknown; code?: unknown; message?: unknown }
    if (typeof name === "string" && TRANSPORT_NAMES.has(name)) return true
    if (typeof status === "number" && (status === 408 || status === 429 || status >= 500)) return true
    if (typeof code === "number" && TRANSPORT_CODES.has(code)) return true
    if (TRANSPORT_TEXT.test(String(message ?? ""))) return true
  }
  return false
}

/** The user's sentence for a refused call. */
export function revertReason(error: unknown): string {
  const kind = revertKind(error)
  if (kind) return REVERT_REASONS[kind]
  return isTransportError(error) ? REVERT_NETWORK : REVERT_UNKNOWN
}

const REVERT_CTAS: Record<keyof typeof REVERT_REASONS, string> = {
  health: "Health factor too low",
  balance: "Insufficient balance",
  liquidity: "Insufficient liquidity",
  borrowCap: "Borrow limit reached",
  depositCap: "Deposit limit reached",
  paused: "Market paused",
  frozen: "Market frozen",
  price: "Price moved",
  priceFeed: "Price unavailable",
  notOwner: "Position changed",
  range: "Range not supported",
  approval: "Approval failed",
  noDebt: "Nothing to repay",
  tooSmall: "Amount too small",
  expired: "Quote expired",
  setup: "Not available yet",
}

/** The main button's short label (a translation key) for a `revertReason`; null for any other text. */
export function revertCta(message: string | null | undefined): string | null {
  if (!message) return null
  if (message === REVERT_UNKNOWN) return "Not possible now"
  if (message === REVERT_NETWORK) return "Try again"
  const kind = (Object.keys(REVERT_REASONS) as (keyof typeof REVERT_REASONS)[]).find((key) => REVERT_REASONS[key] === message)
  return kind ? REVERT_CTAS[kind] : null
}
