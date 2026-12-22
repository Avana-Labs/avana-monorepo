export function getProcessingTitle(verb: string, symbol: string) {
  const labels: Record<string, string> = {
    Borrow: "Borrowing",
    Deposit: "Depositing",
    Withdraw: "Withdrawing",
    Repay: "Repaying",
    Remove: "Removing",
    Claim: "Claiming",
    // Borrow's fee claim: the fallback below would read "Collect feesing".
    "Collect fees": "Collecting fees",
    Swap: "Swapping",
    Pledge: "Pledging",
    Stake: "Staking",
    Unstake: "Unstaking",
    // The fallback read "Cooldowning" (S7-60).
    Cooldown: "Starting cooldown",
    Loop: "Looping",
    Close: "Closing",
    Deleverage: "Deleveraging",
  }
  const label = labels[verb] ?? `${verb.replace(/e$/, "")}ing`
  return `${label} ${symbol}`
}
