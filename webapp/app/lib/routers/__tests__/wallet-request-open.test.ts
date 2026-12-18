import { describe, expect, it } from "vitest"
import {
  dismissLeftOpenWalletRequest,
  leaveOpenWalletRequest,
  trackWalletRequest,
  walletRequestLeftOpen,
  walletRequestOpen,
} from "../wallet-steps"

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe("a request left open in the wallet", () => {
  it("is not flagged when the wallet has nothing to answer", () => {
    leaveOpenWalletRequest()
    expect(walletRequestLeftOpen()).toBe(false)
  })

  it("is flagged by a network switch and cleared when the wallet answers", async () => {
    const prompt = deferred<string>()
    const sent = trackWalletRequest(prompt.promise)
    expect(walletRequestOpen()).toBe(true)
    leaveOpenWalletRequest()
    expect(walletRequestLeftOpen()).toBe(true)
    prompt.resolve("0xhash")
    await expect(sent).resolves.toBe("0xhash")
    expect(walletRequestOpen()).toBe(false)
    expect(walletRequestLeftOpen()).toBe(false)
  })

  it("is cleared by a cancel in the wallet too", async () => {
    const prompt = deferred<string>()
    const sent = trackWalletRequest(prompt.promise)
    leaveOpenWalletRequest()
    prompt.reject(new Error("User rejected the request."))
    await expect(sent).rejects.toThrow("User rejected")
    expect(walletRequestLeftOpen()).toBe(false)
  })

  it("stays flagged after a log out until dismissed, and stops following the request", () => {
    void trackWalletRequest(deferred<string>().promise)
    leaveOpenWalletRequest({ forget: true })
    expect(walletRequestOpen()).toBe(false)
    expect(walletRequestLeftOpen()).toBe(true)
    dismissLeftOpenWalletRequest()
    expect(walletRequestLeftOpen()).toBe(false)
  })
})
