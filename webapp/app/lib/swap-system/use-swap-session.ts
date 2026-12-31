"use client"

import { useCallback, useMemo, useState } from "react"
import { isAddress, type Address } from "viem"
import { rememberIntentToken } from "@/app/lib/activity/intent-token-hints"
import { connectedBorrowWallet } from "@/app/lib/borrow-system/chain-execution-viem"
import type { SendFollow } from "@/app/lib/routers/held-send"
import { formatActivityTokenAmount } from "@/app/lib/currency/format"
import { TRANSACTIONS_UNAVAILABLE } from "@/app/lib/borrow-system/production-transaction-adapter"
import { frontendFeeBps } from "@/app/lib/fees/front-end-fee"
import { sendCallMode, walletCallMode } from "@/app/lib/routers/atomic-batch"
import { liveActionGasUnits } from "@/app/lib/routers/live-gas"
import { useRouterAddresses } from "@/app/lib/routers/router-addresses"
import type { WalletStep } from "@/app/lib/routers/wallet-steps"
import { SWAP_ASSETS, SWAP_CHAIN_ID } from "./catalog"
import { swapProviderFor } from "./providers"
import {
  COW_MAX_PARTNER_FEE_BPS,
  COW_NATIVE_TOKEN,
  createCowSwapProvider,
  type CowSwapConfig,
} from "./providers/cow-swap"
import {
  NATIVE_CURRENCY,
  createUniswapSwapProvider,
  type UniswapPool,
  type UniswapSwapConfig,
} from "./providers/uniswap"
import { useSwapContracts, type SwapContracts } from "./swap-contracts-sync"
import { sendSwap, type SwapApprovalResult, type SwapExecutionDeps } from "./swap-execution"
import { planUniswapSwapSteps, sendUniswapSwap, type UniswapExecutionDeps } from "./uniswap-execution"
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
      // CoW's partner fee counts whole bps: a rate with a tenth (a member's 9.8) is charged as 9, in the user's favour.
      const volumeBps = Math.floor(Math.min(feeBps(), COW_MAX_PARTNER_FEE_BPS))
      return recipient && volumeBps > 0 ? { volumeBps, recipient } : null
    },
  }
}

/**
 * The Uniswap provider's view of the swap chain (Ethereum Sepolia): the Universal Router and V4Quoter named in
 * the manifest's "uniswap-v4" group, the v3 QuoterV2, Permit2 (the routers' when the swap contracts do not name it),
 * the pools, the tokens by symbol (native ETH as v4's currency 0) and the front-end fee. Null while the manifest names
 * no Universal Router or Permit2.
 */
export function uniswapSwapConfig(
  contracts: SwapContracts,
  assets: readonly SwapAsset[],
  options: { permit2: string | null; feeBps: () => number },
): UniswapSwapConfig | null {
  const venue = (name: string) => contracts.venues?.find((entry) => entry.venue === name)
  const v4 = venue("uniswap-v4")
  const universalRouter = v4?.router
  const permit2 = contracts.permit2 ?? options.permit2
  if (!universalRouter || !permit2) return null
  const bySymbol = new Map(contracts.tokens.map((token) => [token.symbol.toUpperCase(), token.address as Address]))
  const recipient = contracts.feeRecipient as Address | null
  const pools: UniswapPool[] = (contracts.pools ?? []).map((pool) =>
    pool.venue === "uniswap-v4"
      ? { ...pool, currency0: pool.currency0 as Address, currency1: pool.currency1 as Address, hooks: pool.hooks as Address }
      : { ...pool, token0: pool.token0 as Address, token1: pool.token1 as Address },
  )
  return {
    chainId: contracts.chainId,
    universalRouter: universalRouter as Address,
    permit2: permit2 as Address,
    v4Quoter: (v4?.quoter as Address | undefined) ?? null,
    v3Quoter: ((contracts.v3Quoter ?? venue("uniswap-v3")?.quoter) as Address | undefined) ?? null,
    pools,
    token(assetId) {
      const asset = assets.find((a) => a.id === assetId)
      if (!asset || !asset.isSwapEnabled || asset.isLpToken) return null
      const address = asset.isNative ? NATIVE_CURRENCY : bySymbol.get(asset.symbol.toUpperCase())
      return address ? { symbol: asset.symbol, address, decimals: asset.decimals, isNative: asset.isNative } : null
    },
    fee() {
      const bips = feeBpsOf(options.feeBps())
      return recipient && bips > 0 ? { recipient, bips } : null
    },
  }
}

/** The most a front-end fee may be: the routers' MAX_FEE_BPS (AvanaRouterBase.sol), 0.25 %. */
export const MAX_FEE_BPS = 25

/** A front-end fee rate the router can take: whole basis points, at most MAX_FEE_BPS. */
export function feeBpsOf(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.min(MAX_FEE_BPS, Math.floor(value))) : 0
}

export function useSwapSession({ walletId, guest = false }: { walletId: string; guest?: boolean }) {
  const [state, setState] = useState<SwapSystemState>({ balances: [], allowances: {}, transactions: [] })
  const providerId = swapProviderFor(SWAP_CHAIN_ID)
  const swapsAvailable = providerId !== null

  // The wallet's balances on the active chain (`use-convex-wallet-balances.ts`); balances handed in through `hydrateBalances` win while set.
  const chainBalances = useConvexProductWalletBalances(walletId, { guest })
  const walletBalances = useMemo(() => {
    const source = state.balances.length > 0 ? state.balances : (chainBalances ?? [])
    return source.filter((balance): balance is UserAssetBalance => balance.walletId === walletId)
  }, [chainBalances, state.balances, walletId])
  // False until the wallet's balances are read: the form never says "Insufficient" for a balance it has not seen.
  const balancesLoaded = state.balances.length > 0 || chainBalances !== undefined

  const contracts = useSwapContracts()
  // Permit2 comes with the chain's routers until the swap contracts name it.
  const routers = useRouterAddresses()
  const cow = useMemo(() => {
    if (providerId !== "cow-swap" || !contracts) return null
    const provider = createCowSwapProvider(cowSwapConfig(contracts, SWAP_ASSETS, () => frontendFeeBps("swap")))
    const chain = swapChain(SWAP_CHAIN_ID)
    const execution: SwapExecutionDeps | null = chain
      ? { chainId: SWAP_CHAIN_ID, chain, provider, wallet: () => connectedBorrowWallet(SWAP_CHAIN_ID) }
      : null
    return { provider, execution }
  }, [contracts, providerId])
  const uniswap = useMemo(() => {
    if (providerId !== "uniswap" || !contracts) return null
    const permit2 = routers.find((entry) => entry.chainId === SWAP_CHAIN_ID)?.permit2 ?? null
    const config = uniswapSwapConfig(contracts, SWAP_ASSETS, { permit2, feeBps: () => frontendFeeBps("swap") })
    const chain = swapChain(SWAP_CHAIN_ID)
    if (!config || !chain) return null
    const symbols = new Map(contracts.tokens.map((token) => [token.address.toLowerCase(), token.symbol]))
    const provider = createUniswapSwapProvider(config, chain, Date.now, (address) => symbols.get(address.toLowerCase()))
    const execution: UniswapExecutionDeps = {
      chainId: SWAP_CHAIN_ID,
      chain,
      provider,
      config,
      wallet: () => connectedBorrowWallet(SWAP_CHAIN_ID, { calls: "swap" }),
    }
    return { provider, execution }
  }, [contracts, providerId, routers])

  const getQuote = useCallback(
    async (request: Omit<SwapQuoteRequest, "walletId">): Promise<SwapQuote> => {
      const provider = uniswap?.provider ?? cow?.provider
      if (!provider) return unsupportedSwapQuote({ ...request, walletId })
      return provider.quote({ ...request, walletId })
    },
    [cow, uniswap, walletId],
  )
  const getIndicativeQuote = useCallback(
    async (request: Omit<SwapQuoteRequest, "walletId">): Promise<SwapQuote> => unsupportedSwapQuote({ ...request, walletId }),
    [walletId],
  )
  // Sending gives the spender the allowance it needs (Permit2 for Uniswap; a permit pre-hook or one approval for
  // CoW), so no approval runs on its own.
  const requiresApproval = useCallback((_assetId: string, _amount: number) => false, [])
  const approve = useCallback(
    async (_assetId: string, _amount: number, _options?: SwapExecutionOptions): Promise<SwapApprovalResult> => {
      if (!uniswap && !cow?.execution) throw new Error(TRANSACTIONS_UNAVAILABLE)
      return { status: "approval_confirmed", hash: null, failureReason: null }
    },
    [cow, uniswap],
  )
  const executeSwap = useCallback(
    async (quote: SwapQuote, options?: SwapExecutionOptions & SendFollow): Promise<SwapTransactionRecord> => {
      // The page that follows the swap gets its sends tied to it.
      const follower = options?.follower
      let record: SwapTransactionRecord
      if (uniswap)
        record = await sendUniswapSwap({ ...uniswap.execution, wallet: () => connectedBorrowWallet(SWAP_CHAIN_ID, { calls: "swap", follower }) }, quote, walletId)
      else if (cow?.execution) record = await sendSwap({ ...cow.execution, wallet: () => connectedBorrowWallet(SWAP_CHAIN_ID, { follower }) }, quote, walletId)
      else throw new Error(TRANSACTIONS_UNAVAILABLE)
      setState((current) => ({ ...current, transactions: [record, ...current.transactions] }))
      if (record.swapTransactionHash) {
        const symbol = SWAP_ASSETS.find((asset) => asset.id === record.inputAssetId)?.symbol ?? record.inputAssetId.toUpperCase()
        rememberIntentToken(record.swapTransactionHash, {
          symbol,
          amountLabel: formatActivityTokenAmount(record.inputAmount, symbol),
        })
      }
      refreshWalletBalances()
      return record
    },
    [cow, uniswap, walletId],
  )
  /**
   * The review's network fee: the gas of the calls `executeSwap` would send for a quoted Uniswap swap, read from the
   * chain without sending anything (live-gas.ts); null when it cannot be read. A CoW order is signed, not sent.
   */
  const estimateNetworkGas = useCallback(
    async (quote: SwapQuote): Promise<number | null> => {
      if (!uniswap || !isAddress(walletId, { strict: false })) return null
      const { chain } = uniswap.execution
      return liveActionGasUnits({
        account: walletId,
        run: (wallet) => sendUniswapSwap({ ...uniswap.execution, wallet: () => wallet(SWAP_CHAIN_ID) }, quote, walletId),
        chain: () => chain,
        callMode: (chainId) => sendCallMode(chainId, "swap"),
      })
    },
    [uniswap, walletId],
  )
  /** The wallet prompts a quoted Uniswap swap asks for (`planUniswapSwapSteps`); null when they cannot be read. */
  const planWalletSteps = useCallback(
    async (quote: SwapQuote): Promise<WalletStep[] | null> => {
      const order = uniswap?.provider.orderQuote(quote.id)
      if (!uniswap || !order || !isAddress(walletId)) return null
      try {
        return await planUniswapSwapSteps({
          chain: uniswap.execution.chain,
          account: walletId,
          order,
          permit2: uniswap.execution.config.permit2,
          router: uniswap.execution.config.universalRouter,
          symbol: order.sell.symbol,
          mode: await walletCallMode(SWAP_CHAIN_ID, "swap"),
        })
      } catch {
        return null
      }
    },
    [uniswap, walletId],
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
      balancesLoaded,
      transactionHistory,
      getQuote,
      getIndicativeQuote,
      requiresApproval,
      approve,
      executeSwap,
      estimateNetworkGas,
      planWalletSteps,
      hydrateBalances,
    }),
    [
      walletId,
      isHydrated,
      swapsAvailable,
      state,
      walletBalances,
      balancesLoaded,
      transactionHistory,
      getQuote,
      getIndicativeQuote,
      requiresApproval,
      approve,
      executeSwap,
      estimateNetworkGas,
      planWalletSteps,
      hydrateBalances,
    ],
  )
}
