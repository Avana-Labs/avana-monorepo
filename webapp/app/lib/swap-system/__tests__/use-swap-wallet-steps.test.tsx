import { act, renderHook, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { markBatchRefused, setCallModeProbe } from "@/app/lib/routers/atomic-batch"
import { BATCHED_STEP, type WalletStep } from "@/app/lib/routers/wallet-steps"
import type { SwapQuote } from "../quote-types"
import { useSwapWalletSteps } from "../use-swap-wallet-steps"

afterEach(() => setCallModeProbe(undefined))

describe("the swap card's wallet prompts", () => {
  it("are planned again after the wallet turns the batch down, so a retry on the same quote shows the real rows", async () => {
    const quote = { id: "q-1" } as SwapQuote
    const signed: WalletStep[] = [{ kind: "approve", oneTime: true }, { kind: "signature" }, { kind: "transaction" }]
    const plans = [[BATCHED_STEP], signed]
    const planWalletSteps = vi.fn(async () => plans.shift() ?? null)
    const session = { planWalletSteps }
    const { result } = renderHook(() => useSwapWalletSteps(session, quote))
    await waitFor(() => expect(result.current).toEqual([BATCHED_STEP]))

    act(() => markBatchRefused("0x00000000000000000000000000000000000000c1", 11155111))
    // Never the old one-window plan once the batch was refused.
    expect(result.current).toBeUndefined()
    await waitFor(() => expect(result.current).toEqual(signed))
    expect(planWalletSteps).toHaveBeenCalledTimes(2)
  })
})
