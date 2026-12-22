import { zeroAddress, type Address } from "viem"
import { describe, expect, it } from "vitest"
import type { QuoteResults } from "@cowprotocol/cow-sdk"
import { TRADABLE_SUPPORTED_CHAIN_IDS } from "@cowprotocol/cow-sdk"
import {
  COW_CHAIN_IDS,
  COW_NATIVE_TOKEN,
  cowSupportsChain,
  createCowSwapProvider,
  usdPriceImpactPct,
  type CowQuoteClient,
  type CowQuoteParams,
  type CowSwapConfig,
  type CowToken,
} from "@/app/lib/swap-system/providers"
import { targetSlippageBps } from "@/app/lib/swap-system/providers/cow-swap"
import { cowSwapConfig } from "@/app/lib/swap-system/use-swap-session"
import { SWAP_ASSETS } from "@/app/lib/swap-system/catalog"

const WALLET: Address = "0x00000000000000000000000000000000000000aa"
const RECIPIENT: Address = "0x00000000000000000000000000000000000000fe"
const USDC: CowToken = { symbol: "USDC", address: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", decimals: 6, isNative: false }
const WETH: CowToken = { symbol: "WETH", address: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2", decimals: 18, isNative: false }
const ETH: CowToken = { symbol: "ETH", address: COW_NATIVE_TOKEN, decimals: 18, isNative: true }

const config: CowSwapConfig = {
  chainId: 1,
  token: (assetId) => ({ usdc: USDC, weth: WETH, eth: ETH })[assetId] ?? null,
  partnerFee: () => ({ volumeBps: 10, recipient: RECIPIENT }),
}

/** A CoW quote of 1 WETH for 3000 USDC: 2 USDC of network costs, 0.10 % partner fee, `slippage` off the rest. */
function results(params: CowQuoteParams, suggested?: number): QuoteResults {
  const slippage = params.slippageBps ?? suggested ?? 50
  const afterNetwork = 2_998_000_000n
  const afterFee = (afterNetwork * 9_990n) / 10_000n
  const afterSlippage = (afterFee * BigInt(10_000 - slippage)) / 10_000n
  return {
    tradeParameters: { ...(params.slippageBps === undefined && suggested !== undefined ? { slippageBps: suggested } : {}) },
    amountsAndCosts: {
      isSell: true,
      costs: {
        networkFee: { amountInSellCurrency: 666_666_666_666_666n, amountInBuyCurrency: 2_000_000n },
        partnerFee: { amount: afterNetwork - afterFee, bps: params.partnerFee?.volumeBps ?? 0 },
        protocolFee: { amount: 0n, bps: 0 },
      },
      beforeAllFees: { sellAmount: params.amount, buyAmount: 3_000_000_000n },
      beforeNetworkCosts: { sellAmount: params.amount, buyAmount: 3_000_000_000n },
      afterProtocolFees: { sellAmount: params.amount, buyAmount: 3_000_000_000n },
      afterNetworkCosts: { sellAmount: params.amount, buyAmount: afterNetwork },
      afterPartnerFees: { sellAmount: params.amount, buyAmount: afterFee },
      afterSlippage: { sellAmount: params.amount, buyAmount: afterSlippage },
      amountsToSign: { sellAmount: params.amount, buyAmount: afterSlippage },
    },
    quoteResponse: { id: 7, expiration: "2099-01-01T00:00:00Z" },
  } as unknown as QuoteResults
}

function fakeClient(suggested?: number) {
  const calls: CowQuoteParams[] = []
  const client: CowQuoteClient = {
    quote: async (params) => {
      calls.push(params)
      return results(params, suggested)
    },
  }
  return { client, calls }
}

const request = { walletId: WALLET, chainId: 1, inputAssetId: "weth", outputAssetId: "usdc", inputAmount: 1, slippageBps: 50 }

describe("CoW swap provider", () => {
  it("lists the EVM chains the SDK trades on", () => {
    expect([...COW_CHAIN_IDS].sort()).toEqual(TRADABLE_SUPPORTED_CHAIN_IDS.filter((id) => id !== 1000000001).sort())
    expect(cowSupportsChain(1)).toBe(true)
    expect(cowSupportsChain(11155111)).toBe(true)
    expect(cowSupportsChain(31337)).toBe(false)
  })

  it("quotes a sell order with the partner fee and CoW's suggested slippage", async () => {
    const { client, calls } = fakeClient(80)
    const quote = await createCowSwapProvider(config, client, () => 1_000).quote(request)
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ chainId: 1, owner: WALLET, sell: WETH, buy: USDC, amount: 10n ** 18n, partnerFee: { volumeBps: 10, recipient: RECIPIENT } })
    expect(calls[0]!.slippageBps).toBeUndefined()
    expect(quote).toMatchObject({ status: "valid", provider: "CoW Protocol", feeBps: 10, slippageBps: 80, route: ["WETH", "USDC"] })
    expect(quote.estimatedOutputAmount).toBeCloseTo(2995.002, 6)
    expect(quote.minimumOutputAmount).toBeCloseTo(2995.002 * 0.992, 3)
    expect(quote.feeAmount).toBeCloseTo(0.001, 9)
    expect(quote.networkFeeAmount).toBeCloseTo(0.000666, 5)
    expect(quote.expiresAt).toBe(1_000 + 60_000)
  })

  it("quotes again at 100 bps when CoW suggests none, and at the request's slippage when it suggests less", async () => {
    const none = fakeClient(undefined)
    const quote = await createCowSwapProvider(config, none.client).quote(request)
    expect(none.calls.map((c) => c.slippageBps)).toEqual([undefined, 100])
    expect(quote.slippageBps).toBe(100)

    const low = fakeClient(20)
    expect((await createCowSwapProvider(config, low.client).quote(request)).slippageBps).toBe(50)
    expect(low.calls.map((c) => c.slippageBps)).toEqual([undefined, 50])
    expect(targetSlippageBps(undefined, 50)).toBe(100)
    expect(targetSlippageBps(140, 50)).toBe(140)
  })

  // Settings → Max slippage is the only slippage control (Josue, 2 Dec 2026): a value set there is the order's limit.
  it("quotes once at exactly the slippage set in Settings, even under CoW's suggestion", async () => {
    const tight = fakeClient(80)
    const provider = createCowSwapProvider(config, tight.client)
    const quote = await provider.quote({ ...request, slippageBps: 10, autoSlippage: false })
    expect(tight.calls.map((c) => c.slippageBps)).toEqual([10])
    expect(quote.slippageBps).toBe(10)
    expect(quote.minimumOutputAmount).toBeCloseTo(2995.002 * 0.999, 3)
    // The order sent and any requote keep the same limit.
    expect(provider.orderQuote(quote.id)!.params.slippageBps).toBe(10)

    const loose = fakeClient(80)
    const wide = await createCowSwapProvider(config, loose.client).quote({ ...request, slippageBps: 300, autoSlippage: false })
    expect(loose.calls.map((c) => c.slippageBps)).toEqual([300])
    expect(wide.minimumOutputAmount).toBeCloseTo(2995.002 * 0.97, 3)
  })

  it("keeps the SDK quote for sending, and quotes again for another owner with the same slippage", async () => {
    const { client, calls } = fakeClient(80)
    const provider = createCowSwapProvider(config, client)
    const quote = await provider.quote({ ...request, walletId: "guest" })
    const kept = provider.orderQuote(quote.id)!
    expect(kept.params.owner).toBe(zeroAddress)
    const again = await provider.requote(kept, { owner: WALLET })
    expect(again.params).toMatchObject({ owner: WALLET, slippageBps: 80 })
    expect(calls).toHaveLength(2)
  })

  it("sells native ETH as CoW's native token", async () => {
    const { client, calls } = fakeClient(80)
    await createCowSwapProvider(config, client).quote({ ...request, inputAssetId: "eth" })
    expect(calls[0]!.sell.address).toBe(COW_NATIVE_TOKEN)
  })

  it("sells exactly the amount asked: 0.1 WETH is 10^17 wei, not toFixed's 6 wei more", async () => {
    const { client, calls } = fakeClient(80)
    await createCowSwapProvider(config, client).quote({ ...request, inputAmount: 0.1 })
    expect(calls[0]!.amount).toBe(100_000_000_000_000_000n)
    const stablecoin = { ...request, inputAssetId: "usdc", outputAssetId: "weth", inputAmount: 570.67 }
    await createCowSwapProvider(config, client).quote(stablecoin)
    expect(calls[1]!.amount).toBe(570_670_000n)
  })

  it("answers unsupported off CoW's chains, for unknown tokens, the same token, or a failed quote; idle for zero", async () => {
    const { client, calls } = fakeClient(80)
    const provider = createCowSwapProvider({ ...config, chainId: 31337 }, client)
    expect((await provider.quote({ ...request, chainId: 31337 })).status).toBe("unsupported")
    const mainnet = createCowSwapProvider(config, client)
    expect((await mainnet.quote({ ...request, outputAssetId: "doge" })).status).toBe("unsupported")
    expect((await mainnet.quote({ ...request, outputAssetId: "weth" })).status).toBe("unsupported")
    expect((await mainnet.quote({ ...request, inputAmount: 0 })).status).toBe("idle")
    expect(calls).toHaveLength(0)
    const failing = createCowSwapProvider(config, { quote: async () => Promise.reject(new Error("NoLiquidity")) })
    expect((await failing.quote(request)).status).toBe("unsupported")
  })

  it("measures price impact against USD prices, net of costs and fees", () => {
    expect(usdPriceImpactPct({ inputAmount: 1, estimatedOutputAmount: 2_940 }, 3_000, 1)).toBeCloseTo(2, 9)
    expect(usdPriceImpactPct({ inputAmount: 1, estimatedOutputAmount: 3_100 }, 3_000, 1)).toBe(0)
    expect(usdPriceImpactPct({ inputAmount: 1, estimatedOutputAmount: 3_000 }, Number.NaN, 1)).toBe(0)
  })
})

describe("CoW config from the manifest", () => {
  const contracts = {
    chainId: 1,
    tokens: [
      { symbol: "USDC", address: USDC.address },
      { symbol: "WETH", address: WETH.address },
    ],
    feeRecipient: RECIPIENT,
  }

  it("resolves tokens by symbol, native ETH as CoW's native token, and no LP or disabled asset", () => {
    const cfg = cowSwapConfig(contracts, SWAP_ASSETS, () => 10)
    expect(cfg.token("usdc")).toEqual(USDC)
    expect(cfg.token("eth")).toEqual(ETH)
    expect(cfg.token("link")).toBeNull()
    expect(cfg.token("wsteth")).toBeNull()
    expect(cfg.token("eth-usdc-lp")).toBeNull()
  })

  it("takes the swap fee rate as the partner fee to the manifest's fee recipient, capped at CoW's 100 bps", () => {
    expect(cowSwapConfig(contracts, SWAP_ASSETS, () => 10).partnerFee()).toEqual({ volumeBps: 10, recipient: RECIPIENT })
    expect(cowSwapConfig(contracts, SWAP_ASSETS, () => 250).partnerFee()).toEqual({ volumeBps: 100, recipient: RECIPIENT })
    expect(cowSwapConfig(contracts, SWAP_ASSETS, () => 0).partnerFee()).toBeNull()
    // A member's rate with a tenth of a bps: CoW counts whole bps, so it is charged as 9.
    expect(cowSwapConfig(contracts, SWAP_ASSETS, () => 9.8).partnerFee()).toEqual({ volumeBps: 9, recipient: RECIPIENT })
    expect(cowSwapConfig({ ...contracts, feeRecipient: null }, SWAP_ASSETS, () => 10).partnerFee()).toBeNull()
  })
})
