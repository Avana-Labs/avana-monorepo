import { act, renderHook } from "@testing-library/react"
import { useState } from "react"
import { describe, expect, it, vi } from "vitest"
import { useActionSubmit } from "../use-action-submit"
import { actionFailure } from "@/app/lib/routers/wallet-steps"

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

  it("blocks a submit on a network the app does not support, with the reason", () => {
    const { result } = renderHook(() => useSubmitFlow())
    let blocked = false
    act(() => {
      blocked = result.current.blockWrongNetwork({ isWrongNetwork: true, blockedReason: "Switch to Ethereum." })
    })
    expect(blocked).toBe(true)
    expect(result.current.outcome).toEqual({ tone: "error", title: "Wrong network", message: "Switch to Ethereum." })
    expect(result.current.blockWrongNetwork({ isWrongNetwork: false })).toBe(false)
  })
})
