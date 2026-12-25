import type { SwapRestrictionReason, UserAssetBalance } from "./contracts"

export type DashboardWalletBalanceRow = {
  id: string
  assetId: string
  symbol: string
  name: string
  amount: number
  valueUsd: number
  sourceType: UserAssetBalance["sourceType"]
  sourceLabel: string
  isLpToken: boolean
  isWalletHeld: boolean
  swappable: boolean
  restrictionReason: SwapRestrictionReason | null
  sourcePositionId?: string
  unitPriceUsd?: number
  ltvPct?: number
}

export const DEMO_SWAP_BALANCES: UserAssetBalance[] = [
  {
    id: "wallet-eth",
    walletId: "demo-wallet",
    assetId: "eth",
    amount: 0.012,
    sourceType: "wallet",
  },
  {
    id: "wallet-usdc",
    walletId: "demo-wallet",
    assetId: "usdc",
    amount: 840,
    sourceType: "wallet",
  },
  {
    id: "wallet-link",
    walletId: "demo-wallet",
    assetId: "link",
    amount: 24,
    sourceType: "wallet",
  },
  {
    id: "wallet-eth-usdc-lp",
    walletId: "demo-wallet",
    assetId: "eth-usdc-lp",
    amount: 6.4,
    ltvPct: 76.5,
    sourceType: "wallet",
  },
  {
    id: "lend-deposited-gho",
    walletId: "demo-wallet",
    assetId: "gho",
    amount: 1250,
    sourceType: "lend_deposited",
    sourcePositionId: "lend-gho",
  },
  {
    id: "multiply-active-eth",
    walletId: "demo-wallet",
    assetId: "eth",
    amount: 3,
    sourceType: "multiply_active",
    sourcePositionId: "multiply-eth-usdc",
  },
]

export function getUserSwapBalances(walletId: string, balances: UserAssetBalance[] = DEMO_SWAP_BALANCES) {
  return balances.filter((balance) => balance.walletId === walletId)
}
