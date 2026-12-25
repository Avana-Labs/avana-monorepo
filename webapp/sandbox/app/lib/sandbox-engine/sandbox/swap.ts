import { v } from "../values"
import { query } from "../_generated/server"
import { requireSandboxWallet } from "./auth"
import { validatedTokenPriceUsd } from "./oraclePrice"
import {
  SWAP_CHAIN_ID,
  SWAP_NETWORK_FEE_USD,
  SWAP_PROVIDER,
  SWAP_QUOTE_TTL_MS,
  computeSwapQuoteMath,
  isWrapPair,
  getSwapEngineAsset,
  isSwapPairRoutable,
} from "./swapQuoteEngine"

import { sandboxSwapFeeBps } from "./swapFee"

const DEFAULT_SLIPPAGE_BPS = 50

/**
 * Authoritative swap quote, computed server-side from the live token oracle via the shared
 * engine (convex/sandbox/swapQuoteEngine.ts) — the same engine recordSwap executes with, so a
 * preview matches what the swap will actually do. Returns the client SwapQuote shape.
 */
export const getQuote = query({
  args: {
    wallet: v.string(),
    inputAssetId: v.string(),
    outputAssetId: v.string(),
    inputAmount: v.number(),
    slippageBps: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const wallet = await requireSandboxWallet(ctx, args.wallet)
    const now = Date.now()
    const slippageBps = args.slippageBps ?? DEFAULT_SLIPPAGE_BPS
    const id = `quote-${wallet}-${args.inputAssetId}-${args.outputAssetId}-${args.inputAmount}-${slippageBps}-${now}`
    const feeBps = await sandboxSwapFeeBps(ctx, wallet, now)
    const input = getSwapEngineAsset(args.inputAssetId)
    const output = getSwapEngineAsset(args.outputAssetId)

    const base = {
      id,
      provider: SWAP_PROVIDER,
      chainId: SWAP_CHAIN_ID,
      inputAssetId: args.inputAssetId,
      outputAssetId: args.outputAssetId,
      inputAmount: args.inputAmount,
      slippageBps,
      networkFeeUsd: SWAP_NETWORK_FEE_USD,
      feeBps,
      createdAt: now,
    }
    const empty = {
      ...base,
      estimatedOutputAmount: 0,
      minimumOutputAmount: 0,
      exchangeRate: 0,
      feeAmount: 0,
      priceImpactPct: 0,
      expiresAt: now,
      route: [] as string[],
    }

    if (!isSwapPairRoutable(args.inputAssetId, args.outputAssetId)) {
      return {
        ...empty,
        status: "unsupported" as const,
        rejectionReason: input?.isLpToken || output?.isLpToken ? "ineligible_lp_token" : "unsupported_pair",
      }
    }
    // `isSwapPairRoutable` guarantees both are defined here.
    const inputSymbol = input!.symbol
    const outputSymbol = output!.symbol

    const [inputPriceUsd, outputPriceUsd] = await Promise.all([
      validatedTokenPriceUsd(ctx, inputSymbol, now),
      validatedTokenPriceUsd(ctx, outputSymbol, now),
    ])
    if (!inputPriceUsd || !outputPriceUsd) {
      return { ...empty, status: "error" as const }
    }

    const math = computeSwapQuoteMath({
      wrap: isWrapPair(inputSymbol, outputSymbol),
      inputAmount: args.inputAmount,
      inputPriceUsd,
      outputPriceUsd,
      slippageBps,
      feeBps,
    })
    return {
      ...base,
      feeBps: math.feeBps,
      status: "valid" as const,
      estimatedOutputAmount: math.estimatedOutputAmount,
      minimumOutputAmount: math.minimumOutputAmount,
      exchangeRate: math.exchangeRate,
      feeAmount: math.feeAmount,
      priceImpactPct: math.priceImpactPct,
      expiresAt: now + SWAP_QUOTE_TTL_MS,
      route: [inputSymbol, outputSymbol],
    }
  },
})
