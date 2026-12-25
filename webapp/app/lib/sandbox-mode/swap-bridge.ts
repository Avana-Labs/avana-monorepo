/* eslint-disable @typescript-eslint/no-explicit-any */
import { SWAP_CHAIN_ID as SANDBOX_SWAP_CHAIN_ID } from "@sandbox/app/lib/swap-system/catalog"

export const SANDBOX_PROVIDER_NAME = "Sandbox"

type SandboxSwapCalls = {
  getQuote(request: any): Promise<any>
  getIndicativeQuote(request: any): Promise<any>
  executeSwap(quote: any, options?: any): Promise<any>
}

/** Asked on the app's id, the engine found no pair and every quote came back unsupported, so a Swap tab's "Try again" never resolved. */
/** The app swap session's flags the Sandbox session lacks: the Sandbox fills every swap itself, on every network, and its balances count as read once the wallet is hydrated. */
export function sandboxSwapFlags(session: { isHydrated?: boolean }): { swapsAvailable: true; balancesLoaded: boolean } {
  return { swapsAvailable: true, balancesLoaded: Boolean(session.isHydrated) }
}

export function sandboxSwapCalls(session: SandboxSwapCalls): SandboxSwapCalls {
  const onSandboxChain = (request: any) => ({ ...request, chainId: SANDBOX_SWAP_CHAIN_ID })
  const toApp = (quote: any, appChainId: number) => {
    if (!quote || typeof quote !== "object") return quote
    // A Sandbox swap is simulated, never sent to CoW or Uniswap: its review and receipt name the Sandbox.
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
