/**
 * Every short reason an action surface gives when it can't do the action: the disabled main button's label (the
 * only text on an action card, owner's button design 8 Dec 2026: no line above the button, no hint under the amount),
 * the line of an empty picker and the empty list of an `/actions` select step. Each is two words, three at most
 * (3 Dec 2026).
 *
 * The values are English translation keys. Callers pass them through `t()` (the select step translates its own
 * props) and fill `{symbol}` or `{amount}` with `.replace`. They live in one place so a single test can hold each
 * line to three words and scan the source for a sentence written inline (`__tests__/status-lines.test.ts`).
 */
export const STATUS_LINES = {
  // The wallet is on another chain (state 2): the button asks it to switch. Not shown over that button any more, which
  // names the chain (C29); kept for the translations.
  wrongNetwork: "Wrong network",
  // A read failed (state 5): the button reads again.
  cantLoad: "Can't load",

  // The market can't act (state 6): the button is disabled.
  depositsPaused: "Deposits paused",
  withdrawalsPaused: "Withdrawals paused",
  // A frozen band (no new pledge, borrow or loop; exits still work).
  marketFrozen: "Market frozen",
  noPrice: "No {symbol} price",

  // Nothing eligible (state 7): the button does the next step. Since C29 no action card shows one of these over a
  // button that already says it; they stay as button labels, picker and select-step lines, and for the translations.
  noToken: "No {symbol} yet",
  noLp: "No LP yet",
  lpNotPledged: "LP not pledged",
  noLpPledged: "No LP pledged",
  nothingToPledge: "Nothing to pledge",
  noDeposit: "No deposit yet",
  noDebt: "No debt yet",
  noLoop: "No loop yet",
  noStake: "No stake yet",
  // Umbrella's Cooldown when nothing more can start: the stake already cooling, or (on chain) an open unstake window.
  stakeCooling: "{amount} cooling",
  readyToUnstake: "Ready to unstake",
  noFees: "No fees yet",
  nothingToCollect: "Nothing to collect",
  cantBorrow: "Can't borrow {symbol}",
  // Sandbox Get LP did not mint (C44): the button offers it again.
  getLpFailed: "Something went wrong",

  // The Swap form's button: no swap on this chain, a pair no venue quotes, an amount it can't swap. A quote that
  // failed for now is "Try again" (`MAIN_BUTTON_LABELS`).
  noSwaps: "No swaps here",
  pairUnavailable: "Pair unavailable",
  invalidAmount: "Invalid amount",
  belowMinimum: "Minimum {amount}",
  aboveMaximum: "Maximum {amount}",
  keepGasReserve: "Keep {amount} ETH",
  insufficient: "Insufficient {symbol}",
  // An Earn withdrawal over what is deposited, and an amount under a cent (R1#9, 23 Dec 2026).
  exceedsDeposit: "Exceeds deposit",
  // One wording on every action (P11: "Below minimum", "Too small" and "Unavailable" for the same dust amount).
  amountBelowMinimum: "Amount too small",
  unpledgedLp: "Unpledged LP · {value}",
  sameToken: "Same token",
  depositedInLend: "Deposited in Lend",
  pledgedAsCollateral: "Pledged as collateral",
  lockedByProtocol: "Locked by protocol",
  notSwappable: "Not swappable",

  // An empty picker.
  pickerNoDebt: "No debt",
  pickerNoCollateral: "No collateral",
  multiplePositions: "Multiple positions",
  nothingToBorrow: "Nothing to borrow",

  // The select step of an `/actions` page: the list's title, then the line under it.
  noResults: "No results found",
  tryAnotherSearch: "Try another search",
  noDepositsFound: "No deposits found",
  depositFirst: "Deposit first",
  noTokens: "No tokens yet",
  getTokensFirst: "Get tokens first",
  borrowFirst: "Borrow first",
  pledgeFirst: "Pledge first",
  getLpFirst: "Get LP first",
  tryAnotherPool: "Try another pool",
  noMatchingMarkets: "No matching markets",
  noOpenPosition: "No open position",
  loadingPosition: "Loading wallet position",
  openOneFirst: "Open one first",

  // The receipt page (/transactions/[hash]): the network has no such transaction, or it never answered. The buttons
  // under the line (the explorer, the dashboard) are the next step.
  receiptNotFound: "Not found",
  receiptNoResponse: "No response",
} as const

/** One of the status lines above, as its English translation key. */
export type StatusLineKey = (typeof STATUS_LINES)[keyof typeof STATUS_LINES]
