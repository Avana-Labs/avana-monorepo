export const STATUS_LINES = {
  wrongNetwork: "Wrong network",
  cantLoad: "Can't load",

  depositsPaused: "Deposits paused",
  withdrawalsPaused: "Withdrawals paused",
  marketFrozen: "Market frozen",
  noPrice: "No {symbol} price",

  noToken: "No {symbol} yet",
  noLp: "No LP yet",
  lpNotPledged: "LP not pledged",
  noLpPledged: "No LP pledged",
  nothingToPledge: "Nothing to pledge",
  noDeposit: "No deposit yet",
  noDebt: "No debt yet",
  noLoop: "No position yet",
  noStake: "No stake yet",
  stakeCooling: "{amount} cooling",
  readyToUnstake: "Ready to unstake",
  noFees: "No fees yet",
  nothingToCollect: "Nothing to collect",
  cantBorrow: "Can't borrow {symbol}",
  getLpFailed: "Something went wrong",

  noSwaps: "No swaps here",
  pairUnavailable: "Pair unavailable",
  invalidAmount: "Invalid amount",
  belowMinimum: "Minimum {amount}",
  aboveMaximum: "Maximum {amount}",
  keepGasReserve: "Keep {amount} ETH",
  insufficient: "Insufficient {symbol}",
  // An Earn withdrawal over what is deposited, and an amount under a cent.
  exceedsDeposit: "Exceeds deposit",
  // One wording on every action (not "Below minimum", "Too small" and "Unavailable" for the same dust amount).
  amountBelowMinimum: "Amount too small",
  unpledgedLp: "Unpledged LP · {value}",
  sameToken: "Same token",
  depositedInLend: "Deposited in Lend",
  pledgedAsCollateral: "Pledged as collateral",
  lockedByProtocol: "Locked by protocol",
  notSwappable: "Not swappable",

  pickerNoDebt: "No debt",
  pickerNoCollateral: "No collateral",
  multiplePositions: "Multiple positions",
  nothingToBorrow: "Nothing to borrow",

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

  // The receipt page (/activity/[hash]): the network has no such transaction, or it never answered.
  receiptNotFound: "Not found",
  receiptNoResponse: "No response",
} as const

export type StatusLineKey = (typeof STATUS_LINES)[keyof typeof STATUS_LINES]
