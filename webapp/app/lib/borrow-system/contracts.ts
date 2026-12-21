import type { BorrowAction, BorrowMarketRecord, BorrowSystemState } from "@/app/lib/borrow-system/model"
import type { AssetDetail, PoolDetail } from "@/app/lib/borrow-detail"
import type { BorrowPageData } from "@/app/lib/data/providers/borrow"
import type { PortfolioBorrowTabData } from "@/app/lib/data/providers/portfolio"
import type { WalletStep } from "@/app/lib/routers/wallet-steps"
import type { TokenFigure } from "@/app/lib/action-system/wallet-flow"

export type TransactionActionType = "deposit" | "borrow" | "repay" | "withdraw" | "liquidate" | "claim"
export type TransactionStatus = "idle" | "pending" | "success" | "failed"
export type TransactionRiskLabel = "safe" | "warning" | "danger"

export type TransactionMetricsSnapshot = {
  collateralValueUsd6: bigint
  borrowCapacityUsd6: bigint
  availableBorrowCapacityUsd6: bigint
  totalBorrowedUsd6: bigint
  currentLtvWad: bigint
  healthFactorWad: bigint | null
  /**
   * The account's liquidation value (USD, 6 decimals): collateral × the Spoke's collateral factor for this account, the
   * health factor's numerator. Set by the chain preview from the Spoke's own account data; absent elsewhere.
   */
  liquidationValueUsd6?: bigint
}

export type TransactionIntent = {
  id: string
  actionType: TransactionActionType
  walletId: string
  marketId?: string
  assetId?: string
  positionId?: string
  /** A pledge's LP NFT (bytes32 position key), when one covers the amount: what the preview and the send both use. */
  positionKey?: `0x${string}`
  /** A borrow whose batch first pledges this wallet LP NFT (Home Borrow with an unpledged LP): one confirmation. */
  pledgePositionKey?: `0x${string}`
  debtPositionId?: string
  amountUsd6: bigint
  requestedAt: number
  simulated: boolean
  payload?: BorrowAction
}

export type TransactionPreview = {
  intent: TransactionIntent
  allowed: boolean
  warnings: string[]
  validationErrors: string[]
  riskLabel: TransactionRiskLabel
  before: TransactionMetricsSnapshot
  after: TransactionMetricsSnapshot
  /** The wallet prompts sending it asks for, in order (`planBorrowWalletSteps`); absent when not predicted. */
  walletSteps?: WalletStep[]
  /** The fees the batch pays, in the tokens it pays them in, and the tokens a part Remove returns. Chain only. */
  fees?: TokenFigure[]
  receives?: TokenFigure[]
}

export type TransactionResult = {
  id: string
  hash: string
  status: TransactionStatus
  actionType: TransactionActionType
  simulated: boolean
  timestamp: number
  explorerUrl?: string
  feeIncluded?: boolean
  blockNumber?: number
  chainId?: number
  error?: string
}

export type SyntheticTransactionReceipt = TransactionResult

export type TransactionHistoryItem = {
  id: string
  intentId: string
  walletId: string
  marketId?: string
  assetId?: string
  kind: TransactionActionType
  status: TransactionStatus
  requestedAmountUsd6: bigint
  executedAmountUsd6: bigint
  simulated: boolean
  timestamp: number
  hash: string
}

export type ActionResult = {
  preview: TransactionPreview
  receipt: SyntheticTransactionReceipt
  result: TransactionResult
  historyItem: TransactionHistoryItem
  state: BorrowSystemState
}

export type WalletReadSnapshot = {
  walletId: string
  transactionHistory: TransactionHistoryItem[]
  creditSnapshot: TransactionMetricsSnapshot
}

export type BaseReadAdapter = {
  mode: "production"
  readWalletSnapshot(walletId: string): Promise<WalletReadSnapshot>
  readMarkets(): Promise<BorrowMarketRecord[]>
  readBorrowPage(walletId: string): Promise<BorrowPageData>
  readPortfolioBorrow(walletId: string): Promise<PortfolioBorrowTabData>
  readPoolDetail(poolId: string): Promise<PoolDetail | null>
  readAssetDetail(assetId: string): Promise<AssetDetail | null>
}

export type ProductionReadAdapter = BaseReadAdapter & {
  mode: "production"
}

export type TransactionAdapter = {
  mode: "production"
  createIntent(action: BorrowAction): TransactionIntent
  previewTransaction(intent: TransactionIntent): Promise<TransactionPreview>
  executeTransaction(intent: TransactionIntent): Promise<ActionResult>
}
