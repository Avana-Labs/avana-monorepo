/* eslint-disable @typescript-eslint/no-explicit-any */
import { SWAP_CHAIN_ID as SANDBOX_SWAP_CHAIN_ID } from "@sandbox/app/lib/swap-system/catalog"

/** The provider a Sandbox quote names: the Sandbox fills every swap itself. */
export const SANDBOX_PROVIDER_NAME = "Sandbox"

/** The Sandbox swap session's calls the app's swap forms use. */
type SandboxSwapCalls = {
  getQuote(request: any): Promise<any>
  getIndicativeQuote(request: any): Promise<any>
  executeSwap(quote: any, options?: any): Promise<any>
}

/**
 * The Sandbox swap session in the app's terms, for the app's swap forms (/swap, the home card and every Swap tab).
 *
 * - Chain: the Sandbox's swap engine trades on its own chain (its catalog's id), while the app's forms ask on this
 *   network's Ethereum id (31337 or 11155111 on a local or test stack). Asked on the app's id, the engine found no pair
 *   and every quote came back unsupported, so a Swap tab's "Try again" never resolved. Requests go to the Sandbox on
 *   its chain, and quotes come back on the app's.
 * - Fee: the Sandbox quotes its fee in the output token; the app's Swap screen reads it in the input token. Quotes are
 *   handed over in the app's terms and handed back unchanged to execute.
 * - Provider: a Sandbox quote names "Sandbox", since nothing is sent to CoW or Uniswap.
 */
/**
 * The app swap session's flags the Sandbox session lacks: the Sandbox fills every swap itself, on every network, and its
 * balances count as read once the wallet is hydrated. Without `balancesLoaded` the form never named a balance problem,
 * and 100 ETH over a 3.64 ETH wallet read "Review" with its fee (QA, 23 Dec).
 */
export function sandboxSwapFlags(session: { isHydrated?: boolean }): { swapsAvailable: true; balancesLoaded: boolean } {
  return { swapsAvailable: true, balancesLoaded: Boolean(session.isHydrated) }
}

export function sandboxSwapCalls(session: SandboxSwapCalls): SandboxSwapCalls {
  const onSandboxChain = (request: any) => ({ ...request, chainId: SANDBOX_SWAP_CHAIN_ID })
  const toApp = (quote: any, appChainId: number) => {
    if (!quote || typeof quote !== "object") return quote
    // A Sandbox swap is simulated, never sent to CoW or Uniswap: its review and receipt name the Sandbox (C14).
    const onAppChain = { ...quote, chainId: appChainId, provider: SANDBOX_PROVIDER_NAME }
    return typeof quote.feeBps === "number" && typeof quote.inputAmount === "number"
      ? { ...onAppChain, feeAmount: (quote.inputAmount * quote.feeBps) / 10_000, sandboxFeeAmount: quote.feeAmount }
      : onAppChain
  }
  const toSandbox = (quote: any) => {
    if (!quote || typeof quote !== "object") return quote
    const { sandboxFeeAmount, ...rest } = quote
    return {
      ...rest,
      chainId: SANDBOX_SWAP_CHAIN_ID,
      ...(sandboxFeeAmount !== undefined ? { feeAmount: sandboxFeeAmount } : {}),
    }
  }
  return {
    getQuote: async (request) => toApp(await session.getQuote(onSandboxChain(request)), request.chainId),
    getIndicativeQuote: async (request) =>
      toApp(await session.getIndicativeQuote(onSandboxChain(request)), request.chainId),
    executeSwap: (quote, options) => session.executeSwap(toSandbox(quote), options),
  }
}
