export function getProcessingTitle(verb: string, symbol: string) {
  const labels: Record<string, string> = {
    Borrow: "Borrowing",
    Deposit: "Depositing",
    Withdraw: "Withdrawing",
    Repay: "Repaying",
    Remove: "Removing",
    Claim: "Claiming",
    Swap: "Swapping",
    Pledge: "Pledging",
    Stake: "Staking",
    Unstake: "Unstaking",
  }
  const label = labels[verb] ?? `${verb.replace(/e$/, "")}ing`
  return `${label} ${symbol}`
}
