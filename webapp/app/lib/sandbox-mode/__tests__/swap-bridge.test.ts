import { describe, expect, it, vi } from "vitest"
import { sandboxSwapCalls, sandboxSwapFlags } from "@/app/lib/sandbox-mode/swap-bridge"
import { MockSwapProvider } from "@sandbox/app/lib/swap-system/quote-provider"
import { SWAP_CHAIN_ID as SANDBOX_SWAP_CHAIN_ID } from "@sandbox/app/lib/swap-system/catalog"

const WALLET = "sandbox-wallet"
/** A local stack's Ethereum id: the chain the app's swap forms ask on there. */
const APP_CHAIN_ID = 31337

function sandboxSession() {
  const engine = new MockSwapProvider()
  const quote = vi.fn((request: Record<string, unknown>) => engine.getQuote({ ...(request as never), walletId: WALLET }))
  return { getQuote: quote, getIndicativeQuote: quote, executeSwap: vi.fn(async (q: unknown) => q) }
}

const request = { chainId: APP_CHAIN_ID, inputAssetId: "usdc", outputAssetId: "eth", inputAmount: 1_000, slippageBps: 50 }

describe("Sandbox swap quotes on a local or test stack", () => {
  // The detail pages' Swap tab asked on the app's chain id and the Sandbox engine found no pair: "Try again" never
  // resolved (Josue, 2 Dec 2026).
  it("answers a quote the app asks on its own chain id", async () => {
    const session = sandboxSession()
    expect((await session.getQuote({ ...request, chainId: APP_CHAIN_ID })).status).toBe("unsupported")

    const calls = sandboxSwapCalls(session)
    const quote = await calls.getQuote(request)
    expect(session.getQuote).toHaveBeenLastCalledWith({ ...request, chainId: SANDBOX_SWAP_CHAIN_ID })
    expect(quote).toMatchObject({ status: "valid", chainId: APP_CHAIN_ID, inputAssetId: "usdc", outputAssetId: "eth" })
    // C14: a simulated swap names the Sandbox as its provider, never CoW or Uniswap.
    expect(quote.provider).toBe("Sandbox")
    expect(quote.estimatedOutputAmount).toBeGreaterThan(0)
    // The app reads the fee in the input token: 30 bps of 1,000 USDC.
    // Avana's stated 10 bps swap fee, in the input token.
    expect(quote.feeAmount).toBeCloseTo(1, 9)
    expect((await calls.getIndicativeQuote(request)).status).toBe("valid")
  })

  it("hands the quote back to the Sandbox on its chain and with its own fee to execute", async () => {
    const session = sandboxSession()
    const calls = sandboxSwapCalls(session)
    const quote = await calls.getQuote(request)
    await calls.executeSwap(quote)
    const sent = session.executeSwap.mock.calls[0]![0] as Record<string, unknown>
    expect(sent.chainId).toBe(SANDBOX_SWAP_CHAIN_ID)
    expect(sent.feeAmount).toBe(quote.sandboxFeeAmount)
    expect(sent).not.toHaveProperty("sandboxFeeAmount")
  })
})

// QA (23 Dec): 100 ETH over a 3.64 ETH Sandbox wallet read "Review" with its fee: the app's form names a balance
// problem only once `balancesLoaded`, which the Sandbox session never set.
describe("the Sandbox swap session's flags", () => {
  it("counts the balances as read once the wallet is hydrated", () => {
    expect(sandboxSwapFlags({ isHydrated: false })).toEqual({ swapsAvailable: true, balancesLoaded: false })
    expect(sandboxSwapFlags({ isHydrated: true })).toEqual({ swapsAvailable: true, balancesLoaded: true })
  })
})
