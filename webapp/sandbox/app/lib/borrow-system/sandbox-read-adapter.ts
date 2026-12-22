import type { BorrowSystemState } from "@sandbox/app/lib/credit-engine"
import type { TransactionHistoryItem } from "./contracts"
import type { SandboxReadAdapter } from "./contracts"
import { buildLegacyTransactionHistory } from "./transaction-history"

/** Loaded on the first read: it brings the seeded pool and asset details, which the session itself never shows. */
const readModel = () => import("./read-model")

export class SandboxBorrowReadAdapter implements SandboxReadAdapter {
  readonly mode = "sandbox" as const
  private readonly state: BorrowSystemState
  private readonly transactionHistory?: TransactionHistoryItem[]

  constructor({
    state,
    transactionHistory,
  }: {
    state: BorrowSystemState
    transactionHistory?: TransactionHistoryItem[]
  }) {
    this.state = state
    this.transactionHistory = transactionHistory
  }

  async readWalletSnapshot(walletId: string) {
    return (await readModel()).buildWalletReadSnapshot(
      this.state,
      walletId,
      this.transactionHistory ?? buildLegacyTransactionHistory(this.state, walletId),
    )
  }

  async readMarkets() {
    return Object.values(this.state.markets)
  }

  async readBorrowPage(walletId: string) {
    return (await readModel()).buildBorrowPageData(this.state, walletId)
  }

  async readPortfolioBorrow(walletId: string) {
    return (await readModel()).buildPortfolioBorrowData(this.state, walletId)
  }

  async readPoolDetail(poolId: string) {
    return (await readModel()).resolvePoolDetailFromState(this.state, this.resolveWalletId(), poolId)
  }

  async readAssetDetail(assetId: string) {
    return (await readModel()).resolveAssetDetailFromState(assetId)
  }

  private resolveWalletId() {
    return Object.keys(this.state.accounts)[0] ?? "demo-wallet"
  }
}
