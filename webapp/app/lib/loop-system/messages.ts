import { parseFeeNeeded } from "@/app/lib/routers/fee-balance"
import { revertCta } from "@/app/lib/routers/revert-reason"

type Translate = (key: string) => string

/**
 * The quote's and the executor's messages through `t()`. They are produced in English by the pure quote and chain
 * code; the UI translates them here, every message a literal key so the locale tests cover all of them.
 */
export function translateLoopMessage(t: Translate, message: string): string {
  switch (message) {
    case "Choose a leverage above the position's current leverage.":
      return t("Choose a leverage above the position's current leverage.")
    case "Choose a leverage below the position's current leverage.":
      return t("Choose a leverage below the position's current leverage.")
    case "Choose a pledged position in this market.":
      return t("Choose a pledged position in this market.")
    case "Pledge a Uniswap v4 position in this market first.":
      return t("Pledge a Uniswap v4 position in this market first.")
    case "Prices for this pool are unavailable. Try again shortly.":
      return t("Prices for this pool are unavailable. Try again shortly.")
    case "The pool price is unavailable. Try again shortly.":
      return t("The pool price is unavailable. Try again shortly.")
    case "The pool's current swap fee is high. Waiting can lower the loop's cost.":
      return t("The pool's current swap fee is high. Waiting can lower the loop's cost.")
    case "The position's liquidity does not cover its debt at the current price.":
      return t("The position's liquidity does not cover its debt at the current price.")
    case "This Loop market is not available.":
      return t("This Loop market is not available.")
    case "This change is too small to unwind.":
      return t("This change is too small to unwind.")
    case "This deleverage leaves the health factor below the market's minimum.":
      return t("This deleverage leaves the health factor below the market's minimum.")
    case "This leverage is above the market's maximum.":
      return t("This leverage is above the market's maximum.")
    case "This position is already at the market's maximum leverage.":
      return t("This position is already at the market's maximum leverage.")
    case "The price impact of this change is too high. Lower the target.":
      return t("The price impact of this change is too high. Lower the target.")
    case "Amount exceeds the available balance.":
      return t("Amount exceeds the available balance.")
    case "This leverage leaves the health factor below the market's minimum.":
      return t("This leverage leaves the health factor below the market's minimum.")
    case "This leverage needs more than 8 loop steps. Lower the target.":
      return t("This leverage needs more than 8 loop steps. Lower the target.")
    case "This market is paused for new loops.":
      return t("This market is paused for new loops.")
    case "This position cannot be unwound at the current price.":
      return t("This position cannot be unwound at the current price.")
    case "This position cannot take a top-up at the current price.":
      return t("This position cannot take a top-up at the current price.")
    case "This position has no borrowing room left at the market's minimum health factor.":
      return t("This position has no borrowing room left at the market's minimum health factor.")
    case "This position has no debt to repay.":
      return t("This position has no debt to repay.")
    case "This position has no liquidity to loop.":
      return t("This position has no liquidity to loop.")
    case "This position has no liquidity to unwind.":
      return t("This position has no liquidity to unwind.")
    case "This position is not in this market's pool.":
      return t("This position is not in this market's pool.")
    case "This position is not pledged in this market.":
      return t("This position is not pledged in this market.")
    case "This target needs a full close. Use Close instead.":
      return t("This target needs a full close. Use Close instead.")
    case "Your accounts are still loading.":
      return t("Your accounts are still loading.")
    case "This leverage would leave the health factor below the market's minimum at current prices. Lower the target.":
      return t("This leverage would leave the health factor below the market's minimum at current prices. Lower the target.")
    case "The loop borrows more than the market can lend. Lower the target.":
      return t("The loop borrows more than the market can lend. Lower the target.")
    case "The quote could not be read from the chain. Try again.":
      return t("The quote could not be read from the chain. Try again.")
    case "Connect the selected wallet on this network.":
      return t("Connect the selected wallet on this network.")
    case "Quote expired":
      return t("Quote expired")
    case "The transaction failed.":
      return t("The transaction failed.")
    case "The transaction reverted.":
      return t("The transaction reverted.")
    case "This network is unavailable.":
      return t("This network is unavailable.")
    case "You rejected the transaction.":
      return t("You rejected the transaction.")
    case "This account's debt is shared across its NFTs in this market. Close repays only what releasing this NFT needs.":
      return t(
        "This account's debt is shared across its NFTs in this market. Close repays only what releasing this NFT needs.",
      )
    case "Acknowledge the price difference to continue.":
      return t("Acknowledge the price difference to continue.")
    case "No route for GHO into this pool's tokens is available right now. Try again shortly.":
      return t("No route for GHO into this pool's tokens is available right now. Try again shortly.")
    case "Avana's routers are not available on this network yet.":
      return t("Avana's routers are not available on this network yet.")
    default: {
      const fee = parseFeeNeeded(message)
      if (fee)
        return t("You need {amount} {symbol} in your wallet for the fee.")
          .replace("{amount}", fee.amount)
          .replace("{symbol}", fee.symbol)
      return t(message)
    }
  }
}

/**
 * The CTA's short label for a blocked quote, from its first (English) reason. The full reason shows in the banner
 * under the form; the button names the cause instead of a generic block.
 */
export function loopBlockedCta(t: Translate, reason: string | undefined): string {
  const fee = parseFeeNeeded(reason)
  if (fee) return t("Insufficient {symbol}").replace("{symbol}", fee.symbol)
  const refused = revertCta(reason)
  if (refused) return t(refused)
  const r = (reason ?? "").toLowerCase()
  if (r.includes("no route for gho")) return t("No route available")
  if (r.includes("health factor below the market")) return t("Leverage too high")
  if (r.includes("could not be read")) return t("Quote unavailable")
  if (r.includes("price") && r.includes("unavailable")) return t("Price unavailable")
  if (r.includes("already at the market's maximum")) return t("At max leverage")
  if (r.includes("above the market's maximum")) return t("Above max leverage")
  if (r.includes("price impact")) return t("Leverage too high")
  if (r.includes("exceeds the available balance")) return t("Insufficient balance")
  if (r.includes("health factor below")) return t("Health factor too low")
  if (r.includes("more than 8 loop steps")) return t("Too many loop steps")
  if (r.includes("more than the market can lend")) return t("Insufficient liquidity")
  if (r.includes("no borrowing room")) return t("No borrowing room")
  if (r.includes("leverage above the position") || r.includes("leverage below the position"))
    return t("Choose a new leverage")
  if (r.includes("full close")) return t("Use Close")
  // One wording for every amount too small to act on (P11: "Below minimum", "Too small", "Unavailable").
  if (r.includes("too small to unwind")) return t("Amount too small")
  if (r === "amount too small" || r.includes("must be positive")) return t("Amount too small")
  if (r.includes("no debt to repay")) return t("Nothing to repay")
  if (r.includes("no liquidity")) return t("No liquidity to use")
  if (r.includes("at the current price")) return t("Not possible at this price")
  if (r.includes("paused")) return t("Market paused")
  if (r.includes("still loading")) return t("Loading accounts")
  if (r.includes("position") || r.includes("pledge")) return t("Choose a position")
  if (r.includes("not available")) return t("Not available")
  return t("Action unavailable")
}
