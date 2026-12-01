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
    case "The chain rejected this loop at current prices. Lower the target or try again.":
      return t("The chain rejected this loop at current prices. Lower the target or try again.")
    case "The chain rejected this unwind at current prices. Try again.":
      return t("The chain rejected this unwind at current prices. Try again.")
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
    default:
      return t(message)
  }
}
