export function getProcessingTitle(verb: string, symbol: string) {
  const labels: Record<string, string> = {
    Borrow: "Borrowing",
    Deposit: "Depositing",
    Withdraw: "Withdrawing",
    Repay: "Repaying",
    Remove: "Removing",
    Claim: "Claiming",
    "Collect fees": "Collecting fees",
    Swap: "Swapping",
    Pledge: "Pledging",
    Stake: "Staking",
    Unstake: "Unstaking",
    Cooldown: "Starting cooldown",
    Leverage: "Leveraging",
    Close: "Closing",
    Deleverage: "Deleveraging",
  }
  const label = labels[verb] ?? `${verb.replace(/e$/, "")}ing`
  return `${label} ${symbol}`
}
