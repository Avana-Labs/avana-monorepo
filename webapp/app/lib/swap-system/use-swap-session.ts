"use client"

import { useCallback, useMemo, useState } from "react"
import type { Address } from "viem"
import { connectedBorrowWallet } from "@/app/lib/borrow-system/chain-execution-viem"
import { TRANSACTIONS_UNAVAILABLE } from "@/app/lib/borrow-system/production-transaction-adapter"
import { frontendFeeBps } from "@/app/lib/fees/front-end-fee"
import { SWAP_ASSETS, SWAP_CHAIN_ID } from "./catalog"
import {
  COW_MAX_PARTNER_FEE_BPS,
  COW_NATIVE_TOKEN,
  cowSupportsChain,
  createCowSwapProvider,
  type CowSwapConfig,
} from "./providers/cow-swap"
import { useSwapContracts, type SwapContracts } from "./swap-contracts-sync"
import { sendSwap, type SwapApprovalResult, type SwapExecutionDeps } from "./swap-execution"
import { swapChain } from "./swap-wallet"
import {
  unsupportedSwapQuote,
  type SwapExecutionOptions,
  type SwapQuote,
  type SwapQuoteRequest,
  type SwapSystemState,
  type SwapTransactionRecord,
} from "./quote-types"
import type { SwapAsset, UserAssetBalance } from "./contracts"
import { refreshWalletBalances, useConvexProductWalletBalances } from "./use-convex-wallet-balances"

/** The CoW provider's view of the swap chain: its tokens by symbol (native ETH as CoW's native token) and the fee. */
export function cowSwapConfig(contracts: SwapContracts, assets: readonly SwapAsset[], feeBps: () => number): CowSwapConfig {
  const bySymbol = new Map(contracts.tokens.map((token) => [token.symbol.toUpperCase(), token.address as Address]))
  const recipient = contracts.feeRecipient as Address | null
  return {
    chainId: contracts.chainId,
    token(assetId) {
      const asset = assets.find((a) => a.id === assetId)
      if (!asset || !asset.isSwapEnabled || asset.isLpToken) return null
      const address = asset.isNative ? COW_NATIVE_TOKEN : bySymbol.get(asset.symbol.toUpperCase())
      return address ? { symbol: asset.symbol, address, decimals: asset.decimals, isNative: asset.isNative } : null
    },
    partnerFee() {
      const volumeBps = Math.min(feeBps(), COW_MAX_PARTNER_FEE_BPS)
      return recipient && volumeBps > 0 ? { volumeBps, recipient } : null
    },
  }
}

/**
 * Swap state of one wallet. Quotes and orders are CoW Protocol's (`providers/cow-swap.ts`, `swap-execution.ts`), the
 * front-end fee as the order's partner fee. On a chain CoW does not serve (the local chains) there is no swap:
 * `swapsAvailable` is false and every quote is unsupported.
 *
 * `guest` marks the guest home workspace's session, which renders outside every ConvexProvider and has
 * no balances to read.
 */
export function useSwapSession({ walletId, guest = false }: { walletId: string; guest?: boolean }) {
  const [state, setState] = useState<SwapSystemState>({ balances: [], allowances: {}, transactions: [] })
  const swapsAvailable = cowSupportsChain(SWAP_CHAIN_ID)

  // The wallet's balances on the active chain (`use-convex-wallet-balances.ts`); balances handed in through
  // `hydrateBalances` win while set.
  const chainBalances = useConvexProductWalletBalances(walletId, { guest })
  const walletBalances = useMemo(() => {
    const source = state.balances.length > 0 ? state.balances : (chainBalances ?? [])
    return source.filter((balance): balance is UserAssetBalance => balance.walletId === walletId)
  }, [chainBalances, state.balances, walletId])

  const contracts = useSwapContracts()
  const provider = useMemo(
    () =>
      swapsAvailable && contracts
        ? createCowSwapProvider(cowSwapConfig(contracts, SWAP_ASSETS, () => frontendFeeBps("swap")))
        : null,
    [contracts, swapsAvailable],
  )

  const execution = useMemo((): SwapExecutionDeps | null => {
    const chain = provider ? swapChain(SWAP_CHAIN_ID) : null
    if (!provider || !chain) return null
    return { chainId: SWAP_CHAIN_ID, chain, provider, wallet: () => connectedBorrowWallet(SWAP_CHAIN_ID) }
  }, [provider])

  const getQuote = useCallback(
    async (request: Omit<SwapQuoteRequest, "walletId">): Promise<SwapQuote> => {
      if (!provider) return unsupportedSwapQuote({ ...request, walletId })
      return provider.quote({ ...request, walletId })
    },
    [provider, walletId],
  )
  // No second CoW request per keystroke: the indicative quote is empty and the Buy card waits for `getQuote`.
  const getIndicativeQuote = useCallback(
    async (request: Omit<SwapQuoteRequest, "walletId">): Promise<SwapQuote> => unsupportedSwapQuote({ ...request, walletId }),
    [walletId],
  )
  // Sending gives the VaultRelayer the allowance it needs (a permit pre-hook or one approval), so no approval runs on its own.
  const requiresApproval = useCallback((_assetId: string, _amount: number) => false, [])
  const approve = useCallback(
    async (_assetId: string, _amount: number, _options?: SwapExecutionOptions): Promise<SwapApprovalResult> => {
      if (!execution) throw new Error(TRANSACTIONS_UNAVAILABLE)
      return { status: "approval_confirmed", hash: null, failureReason: null }
    },
    [execution],
  )
  const executeSwap = useCallback(
    async (quote: SwapQuote, _options?: SwapExecutionOptions): Promise<SwapTransactionRecord> => {
      if (!execution) throw new Error(TRANSACTIONS_UNAVAILABLE)
      const record = await sendSwap(execution, quote, walletId)
      setState((current) => ({ ...current, transactions: [record, ...current.transactions] }))
      refreshWalletBalances()
      return record
    },
    [execution, walletId],
  )
  const hydrateBalances = useCallback(
    (balances: UserAssetBalance[]) => {
      setState((current) => ({
        ...current,
        balances: balances.map((balance) => ({ ...balance, walletId: balance.walletId || walletId })),
      }))
    },
    [walletId],
  )

  const isHydrated = true
  const transactionHistory = state.transactions

  return useMemo(
    () => ({
      walletId,
      isHydrated,
      swapsAvailable,
      state,
      walletBalances,
      transactionHistory,
      getQuote,
      getIndicativeQuote,
      requiresApproval,
      approve,
      executeSwap,
      hydrateBalances,
    }),
    [
      walletId,
      isHydrated,
      swapsAvailable,
      state,
      walletBalances,
      transactionHistory,
      getQuote,
      getIndicativeQuote,
      requiresApproval,
      approve,
      executeSwap,
      hydrateBalances,
    ],
  )
}
