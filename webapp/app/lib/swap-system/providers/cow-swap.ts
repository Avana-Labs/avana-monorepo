import { amountToUnits } from "@/app/lib/action-system/amount-input"
import { deadlineSeconds } from "@/app/lib/settings/app-settings"
import type { Address, Hex } from "viem"
import { formatUnits, zeroAddress } from "@/app/lib/web3/units"
import type { QuoteResults } from "@cowprotocol/cow-sdk"
import type { SwapQuote, SwapQuoteRequest } from "../quote-types"
import type { SwapQuoteProvider } from "./types"

/**
 * Swap quotes from CoW Protocol (contracts/design/routers.md, decision 9). A quote is a CoW `TradingSdk.getQuoteOnly`
 * for a sell order of the typed amount, with the app's front-end fee as the order's partner fee in its appData
 * (`metadata.partnerFee { volumeBps, recipient }`), order class `market` and the slippage in `metadata.quote`. The
 * quote keeps the SDK's result, so the order sent is the order quoted (`swap-execution.ts`).
 *
 * Slippage: a value the user set in Settings → Max slippage is the order's slippage, exactly (as CoW Swap and Uniswap
 * apply a custom value). On Auto it is CoW's suggestion for the pair, at least the request's slippage; 100 bps when
 * CoW suggests none.
 *
 * The SDK is loaded on first use, so pages without a swap do not download it.
 */

export const COW_APP_CODE = "avana-swap"
export const COW_FALLBACK_SLIPPAGE_BPS = 100
/** CoW caps a partner's volume fee at 100 bps. */
export const COW_MAX_PARTNER_FEE_BPS = 100
/** The address CoW reads as the chain's native token, sold through EthFlow and bought unwrapped. */
export const COW_NATIVE_TOKEN: Address = "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE"
/** Seconds a quote is shown before it is quoted again; the order itself stays valid for 30 minutes. */
export const COW_QUOTE_DISPLAY_SECONDS = 60
export const COW_PROVIDER_NAME = "CoW Protocol"

/** EVM chains CoW Protocol trades on (`TRADABLE_SUPPORTED_CHAIN_IDS` of @cowprotocol/cow-sdk 9.3.4, Solana left out). */
export const COW_CHAIN_IDS: readonly number[] = [1, 56, 100, 137, 4663, 8453, 9745, 42161, 43114, 57073, 11155111]

export function cowSupportsChain(chainId: number): boolean {
  return COW_CHAIN_IDS.includes(chainId)
}

/** A swap asset as CoW trades it: its token address (`COW_NATIVE_TOKEN` for the native token) and decimals. */
export type CowToken = { symbol: string; address: Address; decimals: number; isNative: boolean }

export type CowPartnerFee = { volumeBps: number; recipient: Address }

/** A CoW order pre-hook (appData `metadata.hooks.pre`), run by the settlement before the order is filled. */
export type CowHook = { target: Address; callData: Hex; gasLimit: string }

export type CowQuoteParams = {
  chainId: number
  owner: Address
  sell: CowToken
  buy: CowToken
  /** Sell amount in token units. */
  amount: bigint
  /** Fixed slippage; omitted for CoW's suggestion. */
  slippageBps?: number
  partnerFee: CowPartnerFee | null
  preHooks?: readonly CowHook[]
}

/** What the provider asks of CoW: one quote. The default is the SDK's `getQuoteOnly` (`cowQuoteClient`). */
export type CowQuoteClient = { quote(params: CowQuoteParams): Promise<QuoteResults> }

/** A quote the provider answered, kept so that its order is the one signed. */
export type CowOrderQuote = { params: CowQuoteParams; results: QuoteResults }

export type CowSwapConfig = {
  chainId: number
  /** The swap asset's token on the chain, or null when the chain's manifest does not list it. */
  token(assetId: string): CowToken | null
  /** The partner fee of a swap now: the front-end fee rate and the manifest's fee recipient; null for none. */
  partnerFee(): CowPartnerFee | null
}

export type CowSwapProvider = SwapQuoteProvider & {
  orderQuote(quoteId: string): CowOrderQuote | undefined
  /** Quotes again with the same tokens and amount for another owner or with pre-hooks; slippage as the first quote. */
  requote(quote: CowOrderQuote, change: { owner: Address; preHooks?: readonly CowHook[] }): Promise<CowOrderQuote>
}

/** Quotes whose SDK result is kept for sending; older ones are dropped first. */
const KEPT_QUOTES = 32

/** The sell amount in base units, from the digits it prints as: 0.1 is 10^17 wei, never toFixed's 6 wei more. */
function toUnits(amount: number, decimals: number): bigint {
  return amountToUnits(amount, decimals)
}

/** The quote's slippage: the one CoW suggested (set on the trade parameters), else the one asked for. */
export function quotedSlippageBps(results: QuoteResults, asked: number | undefined): number | undefined {
  return results.tradeParameters.slippageBps ?? asked
}

/** The slippage a swap uses: CoW's suggestion, at least `floorBps`; the fallback when CoW suggests none. */
export function targetSlippageBps(suggested: number | undefined, floorBps: number): number {
  return Math.max(floorBps, suggested ?? COW_FALLBACK_SLIPPAGE_BPS)
}

/** The Swap UI's quote of a CoW quote. Amounts out are after network costs and the partner fee; the minimum after slippage. */
export function cowSwapQuote(
  request: SwapQuoteRequest,
  quote: CowOrderQuote,
  id: string,
  now: number,
): SwapQuote {
  const { params, results } = quote
  const a = results.amountsAndCosts
  const out = Number(formatUnits(a.afterPartnerFees.buyAmount, params.buy.decimals))
  const feeBps = a.costs.partnerFee.bps
  const expiration = Date.parse(results.quoteResponse.expiration)
  return {
    id,
    status: out > 0 ? "valid" : "unsupported",
    provider: COW_PROVIDER_NAME,
    chainId: request.chainId,
    inputAssetId: request.inputAssetId,
    outputAssetId: request.outputAssetId,
    inputAmount: request.inputAmount,
    estimatedOutputAmount: out,
    minimumOutputAmount: Number(formatUnits(a.afterSlippage.buyAmount, params.buy.decimals)),
    exchangeRate: request.inputAmount > 0 ? out / request.inputAmount : 0,
    feeAmount: (request.inputAmount * feeBps) / 10_000,
    feeBps,
    // CoW quotes carry no market price; the Swap page measures the impact against USD prices.
    priceImpactPct: 0,
    slippageBps: quotedSlippageBps(results, params.slippageBps) ?? request.slippageBps,
    networkFeeUsd: 0,
    networkFeeAmount: Number(formatUnits(a.costs.networkFee.amountInSellCurrency, params.sell.decimals)),
    expiresAt: Math.min(Number.isFinite(expiration) ? expiration : Infinity, now + COW_QUOTE_DISPLAY_SECONDS * 1000),
    createdAt: now,
    route: [params.sell.symbol, params.buy.symbol],
    ...(out > 0 ? {} : { rejectionReason: "unsupported_pair" as const }),
  }
}

/**
 * The price impact of a quote in %: the USD value it gives out (after network costs and fees) against the USD value
 * of its input; 0 when either price is unknown.
 */
export function usdPriceImpactPct(quote: Pick<SwapQuote, "inputAmount" | "estimatedOutputAmount">, inputPriceUsd: number, outputPriceUsd: number): number {
  const valueIn = quote.inputAmount * inputPriceUsd
  const valueOut = quote.estimatedOutputAmount * outputPriceUsd
  if (!Number.isFinite(valueIn) || !Number.isFinite(valueOut) || valueIn <= 0) return 0
  return Math.max(0, (1 - valueOut / valueIn) * 100)
}

/** The impact a review shows: the quote's own when it states one (Sandbox), so the receipt (which stores it) agrees. */
export function shownPriceImpactPct(
  quote: Pick<SwapQuote, "inputAmount" | "estimatedOutputAmount" | "priceImpactPct">,
  inputPriceUsd: number,
  outputPriceUsd: number,
): number {
  return quote.priceImpactPct > 0 ? quote.priceImpactPct : usdPriceImpactPct(quote, inputPriceUsd, outputPriceUsd)
}

function emptyQuote(request: SwapQuoteRequest, now: number, status: SwapQuote["status"]): SwapQuote {
  return {
    id: `quote-${request.inputAssetId}-${request.outputAssetId}-${now}`,
    status,
    provider: COW_PROVIDER_NAME,
    chainId: request.chainId,
    inputAssetId: request.inputAssetId,
    outputAssetId: request.outputAssetId,
    inputAmount: request.inputAmount,
    estimatedOutputAmount: 0,
    minimumOutputAmount: 0,
    exchangeRate: 0,
    feeAmount: 0,
    feeBps: 0,
    priceImpactPct: 0,
    slippageBps: request.slippageBps,
    networkFeeUsd: 0,
    expiresAt: now,
    createdAt: now,
    route: [],
    ...(status === "unsupported" ? { rejectionReason: "unsupported_pair" as const } : {}),
  }
}

const lower = (value: string) => value.toLowerCase()

export function createCowSwapProvider(
  config: CowSwapConfig,
  client: CowQuoteClient = cowQuoteClient(),
  clock: () => number = Date.now,
): CowSwapProvider {
  const quotes = new Map<string, CowOrderQuote>()
  let sequence = 0

  async function quoteAt(params: CowQuoteParams, floorBps: number, auto: boolean): Promise<CowOrderQuote> {
    // A value set in Settings is the user's limit: one quote at exactly that slippage, so the minimum received is
    // the one they asked for, even when it is tighter than CoW's suggestion.
    if (!auto) {
      const fixed = { ...params, slippageBps: floorBps }
      return { params: fixed, results: await client.quote(fixed) }
    }
    // Auto: CoW's suggestion first; quoted again at the target when the suggestion is missing or under the floor.
    const results = await client.quote({ ...params, slippageBps: undefined })
    const suggested = results.tradeParameters.slippageBps
    const target = targetSlippageBps(suggested, floorBps)
    if (suggested === target) return { params: { ...params, slippageBps: undefined }, results }
    const fixed = { ...params, slippageBps: target }
    return { params: fixed, results: await client.quote(fixed) }
  }

  return {
    id: "cow-swap",
    name: COW_PROVIDER_NAME,
    orderQuote: (quoteId) => quotes.get(quoteId),
    async requote(quote, change) {
      const slippageBps = quotedSlippageBps(quote.results, quote.params.slippageBps)
      const params: CowQuoteParams = {
        ...quote.params,
        owner: change.owner,
        ...(slippageBps !== undefined ? { slippageBps } : {}),
        ...(change.preHooks ? { preHooks: change.preHooks } : {}),
      }
      return { params, results: await client.quote(params) }
    },
    async quote(request) {
      const now = clock()
      const sell = config.token(request.inputAssetId)
      const buy = config.token(request.outputAssetId)
      if (request.chainId !== config.chainId || !cowSupportsChain(config.chainId) || !sell || !buy) {
        return emptyQuote(request, now, "unsupported")
      }
      if (lower(sell.address) === lower(buy.address)) return emptyQuote(request, now, "unsupported")
      const amount = toUnits(request.inputAmount, sell.decimals)
      if (amount === 0n) return emptyQuote(request, now, "idle")
      const owner = /^0x[0-9a-fA-F]{40}$/.test(request.walletId) ? (request.walletId as Address) : zeroAddress
      let quote: CowOrderQuote
      try {
        quote = await quoteAt(
          { chainId: config.chainId, owner, sell, buy, amount, partnerFee: config.partnerFee() },
          request.slippageBps,
          request.autoSlippage !== false,
        )
      } catch {
        // No route for the pair or amount (CoW answers NoLiquidity, SellAmountDoesNotCoverFee, …).
        return emptyQuote(request, now, "unsupported")
      }
      const id = `cow-${request.inputAssetId}-${request.outputAssetId}-${now}-${++sequence}`
      quotes.set(id, quote)
      if (quotes.size > KEPT_QUOTES) quotes.delete(quotes.keys().next().value!)
      return cowSwapQuote(request, quote, id, now)
    },
  }
}

// ─── The SDK, loaded on first use ───

type CowModules = {
  cow: typeof import("@cowprotocol/cow-sdk")
  adapter: InstanceType<typeof import("@cowprotocol/sdk-viem-adapter").ViemAdapter>
}

let loaded: Promise<CowModules> | null = null

/** The CoW SDK with its viem adapter set (the SDK hashes appData and orders through it). */
export function loadCowSdk(): Promise<CowModules> {
  loaded ??= (async () => {
    const [cow, { ViemAdapter }, viem, { chainPublicClient }, { SWAP_CHAIN_ID }] = await Promise.all([
      import("@cowprotocol/cow-sdk"),
      import("@cowprotocol/sdk-viem-adapter"),
      import("viem"),
      import("@/app/lib/chain/public-client"),
      import("../catalog"),
    ])
    // Quoting and hashing make no chain reads; a chain without an RPC gets a client that refuses them.
    const provider =
      chainPublicClient(SWAP_CHAIN_ID) ??
      (viem.createPublicClient({
        transport: viem.custom({ request: async () => Promise.reject(new Error("No RPC for this chain.")) }),
      }) as unknown as import("viem").PublicClient)
    const adapter = new ViemAdapter({ provider })
    cow.setGlobalAdapter(adapter)
    return { cow, adapter }
  })()
  loaded.catch(() => {
    loaded = null
  })
  return loaded
}

/** `TradingSdk.getQuoteOnly` for a sell order, with the appData the order will carry. */
export function cowQuoteClient(): CowQuoteClient {
  return {
    async quote(params) {
      const { cow } = await loadCowSdk()
      const sdk = new cow.TradingSdk({ chainId: params.chainId as never, appCode: COW_APP_CODE, env: "prod" })
      const partnerFee = params.partnerFee && params.partnerFee.volumeBps > 0 ? params.partnerFee : undefined
      return sdk.getQuoteOnly(
        {
          owner: params.owner,
          kind: cow.OrderKind.SELL,
          sellToken: params.sell.address,
          sellTokenDecimals: params.sell.decimals,
          buyToken: params.buy.address,
          buyTokenDecimals: params.buy.decimals,
          amount: params.amount.toString(),
          validFor: deadlineSeconds(),
          ...(params.slippageBps !== undefined ? { slippageBps: params.slippageBps } : {}),
          ...(partnerFee ? { partnerFee } : {}),
        },
        params.preHooks?.length
          ? { appData: { metadata: { hooks: { pre: params.preHooks.map((hook) => ({ ...hook })) } } } }
          : undefined,
      )
    },
  }
}
