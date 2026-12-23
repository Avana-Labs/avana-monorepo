import { parseFeeNeeded } from "@/app/lib/routers/fee-balance"
import { revertCta } from "@/app/lib/routers/revert-reason"

type BlockedCta = {
  /** Short, button-sized label describing why the action can't proceed. */
  label: string
  /** The token `{symbol}` in the label names, when it is not the one the action spends (its fee's). */
  symbol?: string
}

/**
 * Map a block reason (raw engine text or a `humanizeBlockedReason` string) to a short
 * primary-button label. The gate lives on the CTA itself, not a dialog.
 *
 * `symbol` is the asset the action spends, used for balance messages.
 */
export function blockedCtaLabel(reason: string, options?: { symbol?: string }): BlockedCta {
  const fee = parseFeeNeeded(reason)
  if (fee) return { label: "Insufficient {symbol}", symbol: fee.symbol }
  const refused = revertCta(reason)
  if (refused) return { label: refused }
  const r = reason.toLowerCase()
  const symbol = options?.symbol?.trim()

  // An amount under a cent (DUST_AMOUNT) and an Earn withdrawal over the deposit (R1#9, 23 Dec 2026).
  // Any amount too small to act on ("This withdrawal is too small.") reads one way (P11), never "Not available".
  if (r === "amount too small" || r.includes("too small")) return { label: "Amount too small" }
  if (r.includes("exceeds your deposit")) return { label: "Exceeds deposit" }
  if (r.includes("withdrawal window expired")) return { label: "Restart cooldown" }
  if (r.includes("start a new cooldown") || r.includes("complete cooldown before"))
    return { label: "Wait for cooldown" }
  if (r.includes("coverage scope is inactive")) return { label: "Coverage inactive" }
  if (r.includes("no rewards")) return { label: "Nothing to claim" }
  if (r.includes("no fees")) return { label: "No fees yet" }
  if (r.includes("select fees")) return { label: "Select fees" }

  if (r.includes("no collateral") || (r.includes("deposit") && (r.includes("before") || r.includes("collateral")))) {
    return { label: "No collateral" }
  }
  if (r.includes("no open position") || r.includes("no position to") || r.includes("no position selected")) {
    return { label: "No position" }
  }

  if (r.includes("borrowing unavailable") || (r.includes("borrow") && r.includes("unavailable"))) {
    return { label: "Borrowing unavailable" }
  }
  if (r.includes("liquidity")) return { label: "Insufficient liquidity" }
  // A withdrawal over what is deposited (Sepolia's lend preview) reads as every other amount over a balance.
  if (r.includes("exceeds your available withdrawal")) {
    return { label: symbol ? "Insufficient {symbol}" : "Insufficient balance" }
  }
  if (/\blp\b/.test(r)) return { label: "Insufficient LP" }
  if (r.includes("balance") && (r.includes("insufficient") || r.includes("enough") || r.includes("exceed"))) {
    // Return a translation key with a {symbol} placeholder (interpolated at render)
    // so the label localizes — token tickers themselves are never translated.
    return { label: symbol ? "Insufficient {symbol}" : "Insufficient balance" }
  }
  if (
    r.includes("borrowing power") ||
    r.includes("available credit") ||
    r.includes("safely support") ||
    r.includes("at risk") ||
    r.includes("liquidation") ||
    r.includes("insolvent") ||
    r.includes("maximum") ||
    r.includes("health factor")
  ) {
    return { label: "Reduce amount" }
  }
  if (r.includes("supply cap")) return { label: "Supply cap reached" }
  if (r.includes("paused")) return { label: "Market paused" }
  if (r.includes("price") && (r.includes("unavailable") || r.includes("stale") || r.includes("missing"))) {
    return { label: "Price unavailable" }
  }
  if (r.includes("not supported") || r.includes("unavailable") || r.includes("disabled")) {
    return { label: "Not available" }
  }
  if (r.includes("nothing to claim")) return { label: "Nothing to claim" }
  if (r.includes("not enough ava")) return { label: "Not enough AVA" }
  const redeemLimit = /^(Min|Max) ([\d.,]+) AVA$/.exec(reason)
  if (redeemLimit) return { label: reason }
  if (r.includes("largest discount")) return { label: "Discount limit reached" }
  if (r.includes("select rewards")) return { label: "Select rewards" }
  if (r.includes("no deposited position") || r.includes("position does not exist")) {
    return { label: "Nothing to withdraw" }
  }
  if (r.includes("nothing to repay") || r.includes("no debt")) return { label: "Nothing to repay" }
  if (r.includes("nothing to remove")) return { label: "Nothing to remove" }
  if (r.includes("nothing to withdraw")) return { label: "Nothing to withdraw" }
  if (r.includes("positive") || r.includes("greater than zero")) return { label: "Enter an amount" }

  // An unknown block reads "Not available", never "Reduce amount" (empty-states spec, Josue 2 Dec 2026).
  return { label: "Not available" }
}
