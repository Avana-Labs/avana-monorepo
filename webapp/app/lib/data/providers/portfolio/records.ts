export type PortfolioActivityProduct = "borrow" | "pool" | "lend" | "rewards" | "swap" | "wallet"

export type PortfolioActivityKind =
  | "swap"
  | "supply"
  | "withdraw"
  | "borrow"
  | "repay"
  | "pledge"
  // Sandbox "Get LP" (C44): the wallet's tokens turned into a pool's LP.
  | "addLiquidity"
  | "claim"
  | "stake"
  | "startCooldown"
  | "unstake"
  | "open"
  | "addCollateral"
  | "reduce"
  | "close"
  | "rebalance"
  | "interest"
  | "liquidation"
  | "loop"
  | "deleverage"
  // Points spent on a fee discount (Rewards' Redeem): no tokens move.
  | "redeem"
  // Test funds the onboarding grant sent the wallet (Sandbox's starter grant, the testnet faucet).
  | "grant"

export type PortfolioActivityStatus = "confirmed" | "pending" | "failed"

export type PortfolioStrategyTone = "conservative" | "moderate" | "aggressive"

export type PortfolioWalletProfileRecord = {
  id: string
  walletAddress: string
}

export type PortfolioPoolVisualRecord = {
  symbol: string
  shortLabel: string
  bgClassName: string
  textClassName: string
}

export type PortfolioPoolRecord = {
  id: string
  name: string
  venue: string
  category: string
  collateralUsd: number
  maxLtv: number
  borrowPowerUsd: number
  liquidationUsd: number
  pairApr: number
  visuals: [PortfolioPoolVisualRecord, PortfolioPoolVisualRecord]
}

export type PortfolioSnapshotRecord = {
  walletProfileId: string
  timestamp: string
  totalValueUsd: number
  totalSuppliedUsd: number
  totalBorrowedUsd: number
  availableToBorrowUsd: number
  totalEarnedUsd: number
}

export type PortfolioSupplyRecord = {
  id: string
  walletProfileId: string
  symbol: string
  name: string
  balance: number
  priceUsd: number
  suppliedUsd: number
  earnedUsd: number
  dailyEarnedUsd: number
  apyPct: number
}

export type PortfolioDebtRecord = {
  id: string
  walletProfileId: string
  poolId: string
  debtAssetSymbol: string
  borrowedUsd: number
  borrowAprPct: number
  accruedInterestUsd: number
  dailyInterestUsd: number
}

export type PortfolioCollateralRecord = {
  id: string
  walletProfileId: string
  pool: PortfolioPoolRecord
  borrowedUsd: number
  healthFactor: number | null
  pairApr: number
  feesUsd: number
}

export type PortfolioActivityRecord = {
  id: string
  walletProfileId: string
  at: string
  product: PortfolioActivityProduct
  kind: PortfolioActivityKind
  status: PortfolioActivityStatus
  amountUsd: number
  primaryLabel: string
  secondaryLabel: string
  txHash: string
  marketId?: string
}

export type PortfolioStrategyPoolRecord = {
  name: string
  apyPct: number
  tvlUsd: number
  isUp: boolean
  allocationUsd: number
}

export type PortfolioStrategyBucketRecord = {
  title: string
  description: string
  apyRangeLabel: string
  tone: PortfolioStrategyTone
  pools: PortfolioStrategyPoolRecord[]
}

export type PortfolioRewardsRecord = {
  walletProfileId: string
  claimableUsd: number
  earnedUsd: number
  settledUsd: number
  pendingUsd: number
}

export type PortfolioPageRecords = {
  walletProfile: PortfolioWalletProfileRecord
  snapshots: PortfolioSnapshotRecord[]
  supplies: PortfolioSupplyRecord[]
  debts: PortfolioDebtRecord[]
  collaterals: PortfolioCollateralRecord[]
  activity: PortfolioActivityRecord[]
  strategies: PortfolioStrategyBucketRecord[]
  rewards: PortfolioRewardsRecord
}
