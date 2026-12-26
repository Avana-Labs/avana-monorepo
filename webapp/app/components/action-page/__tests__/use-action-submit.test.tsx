import { act, renderHook } from "@testing-library/react"
import { useState } from "react"
import { describe, expect, it, vi } from "vitest"
import { useActionSubmit } from "../use-action-submit"
import { actionFailure, CANCELLED_REASON } from "@/app/lib/routers/wallet-steps"
import { SEND_CANCELLED, SendCancelledError } from "@/app/lib/routers/send-messages"

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

function useSubmitFlow() {
  const [stage, setStage] = useState("review")
  return { stage, ...useActionSubmit({ setStage, fallbackMessage: "Transaction was cancelled" }) }
}

describe("useActionSubmit", () => {
  it("runs a submit once, pending while it signs, and leaves the success stage to the page", async () => {
    const { result } = renderHook(() => useSubmitFlow())
    let finish: () => void = () => {}
    const run = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)))

    let first: Promise<void> = Promise.resolve()
    act(() => {
      first = result.current.submit(run)
      // A double click: the second call in the same frame is ignored.
      void result.current.submit(run)
    })
    expect(run).toHaveBeenCalledTimes(1)
    expect(result.current.isPending).toBe(true)

    await act(async () => {
      finish()
      await first
    })
    expect(result.current.isPending).toBe(false)
    expect(result.current.outcome).toBeNull()
    expect(result.current.stage).toBe("review")
  })

  it("turns a failure into the review's failure notice with the plain-language reason, ready to retry", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    const { result } = renderHook(() => useSubmitFlow())
    await act(() => result.current.submit(async () => Promise.reject("not an Error")))
    expect(result.current.stage).toBe("review")
    expect(result.current.isPending).toBe(false)
    expect(result.current.outcome).toBeNull()
    expect(actionFailure()).toBe("Transaction was cancelled")

    // The same button retries from the review, and the notice leaves.
    const retry = vi.fn(async () => {})
    await act(() => result.current.submit(retry))
    expect(retry).toHaveBeenCalledTimes(1)
    expect(actionFailure()).toBeNull()
    error.mockRestore()
  })

  it("reads a cancel sent from the wallet like a rejection, never as an error", async () => {
    const { result } = renderHook(() => {
      const [, setStage] = useState("review")
      return useActionSubmit({ setStage, fallbackMessage: "Transaction failed" })
    })
    await act(() => result.current.submit(async () => Promise.reject(new SendCancelledError())))
    expect(actionFailure()).toBe(CANCELLED_REASON)
    // The page rethrew the send's words as a plain error.
    await act(() => result.current.submit(async () => Promise.reject(new Error(SEND_CANCELLED))))
    expect(actionFailure()).toBe(CANCELLED_REASON)
  })

  it("switches the wallet first on another chain, and stops only when the switch is rejected", async () => {
    const { result } = renderHook(() => useSubmitFlow())
    expect(await result.current.blockWrongNetwork({ isWrongNetwork: false })).toBe(false)
    const ok = vi.fn(async () => true)
    expect(await result.current.blockWrongNetwork({ isWrongNetwork: true, switchToTarget: ok })).toBe(false)
    expect(ok).toHaveBeenCalledTimes(1)
    let blocked = false
    await act(async () => {
      blocked = await result.current.blockWrongNetwork({ isWrongNetwork: true, switchToTarget: async () => false })
    })
    expect(blocked).toBe(true)
    expect(result.current.outcome).toBeNull()
  })
})
