"use client"

import { useCallback, useMemo, useState } from "react"
import { TRANSACTIONS_UNAVAILABLE } from "@/app/lib/borrow-system/production-transaction-adapter"
import { SWAP_ASSETS } from "./catalog"
import { gasCostUsd, onchainPoolsConfig, quoteWithFrontendFee, swapChainClient } from "./onchain-config"
import { resolveSwapQuoteProvider } from "./providers"
import { useSwapContracts } from "./swap-contracts-sync"
import { sendSwap, type SwapApprovalResult, type SwapExecutionDeps } from "./swap-execution"
import { connectedSwapWallet, swapPublicClient, viemSwapChain } from "./swap-wallet"
import {
  type SwapExecutionOptions,
  type SwapQuote,
  type SwapQuoteRequest,
  type SwapSystemState,
  type SwapTransactionRecord,
} from "./quote-types"
import type { UserAssetBalance } from "./contracts"
import { refreshWalletBalances, useConvexProductWalletBalances } from "./use-convex-wallet-balances"

/**
 * Swap state of one wallet. Quotes come from the network's provider (NEXT_PUBLIC_AVANA_SWAP_PROVIDER):
 * the chain's own pools on the local chains, with the Q-409 fee taken from the input; CoW Swap,
 * which answers "unsupported" until connected, elsewhere. On the chain's own pools the swap is one
 * `AvanaActionRouter` call from the connected wallet, its input pulled by the signature the call
 * carries (`swap-execution.ts`), so there is no separate approval step; elsewhere none runs yet.
 *
 * `guest` marks the guest home workspace's session, which renders outside every ConvexProvider and has
 * no balances to read.
 */
export function useSwapSession({ walletId, guest = false }: { walletId: string; guest?: boolean }) {
  const [state, setState] = useState<SwapSystemState>({ balances: [], allowances: {}, transactions: [] })

  // The wallet's balances on the active chain (`use-convex-wallet-balances.ts`); balances handed in through
  // `hydrateBalances` win while set.
  const chainBalances = useConvexProductWalletBalances(walletId, { guest })
  const walletBalances = useMemo(() => {
    const source = state.balances.length > 0 ? state.balances : (chainBalances ?? [])
    return source.filter((balance): balance is UserAssetBalance => balance.walletId === walletId)
  }, [chainBalances, state.balances, walletId])

  const contracts = useSwapContracts()
  const provider = useMemo(() => {
    const client = contracts ? swapChainClient() : null
    const config =
      contracts && client
        ? onchainPoolsConfig(contracts, SWAP_ASSETS, { networkFeeUsd: gasCostUsd(client, contracts.nativeUsdFeed) })
        : null
    return resolveSwapQuoteProvider(config && client ? { config, client } : null)
  }, [contracts])

  // Sending on the chain's own pools: the routes the provider priced, the chain and the connected wallet.
  const execution = useMemo((): SwapExecutionDeps | null => {
    const client = contracts ? swapPublicClient() : null
    if (!contracts || !client || !provider.executionRoute) return null
    return {
      contracts,
      assets: SWAP_ASSETS,
      chain: viemSwapChain(client),
      wallet: connectedSwapWallet,
      executionRoute: provider.executionRoute,
    }
  }, [contracts, provider])
  const getQuote = useCallback(
    async (request: Omit<SwapQuoteRequest, "walletId">): Promise<SwapQuote> => {
      return quoteWithFrontendFee(provider, { ...request, walletId }, SWAP_ASSETS)
    },
    [provider, walletId],
  )
  const getIndicativeQuote = getQuote
  // The swap call carries its own pull (one Permit2 or EIP-2612 signature), so no approval is ever sent on its own.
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
