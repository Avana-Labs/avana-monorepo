import { keccak256, type Hex } from "viem"
import { describe, expect, it, vi } from "vitest"
import { isTransientRpcError, retryingRpc, sendRawWithRetry, withRetry } from "../retry"

/** A busy RPC (QuickNode 429, 8 Dec 2026): reads and sends are asked again; a revert is final; a resend counts once. */

const noWait = { sleep: async () => undefined }
const http429 = Object.assign(new Error("HTTP request failed. Status: 429"), { status: 429 })

describe("faucet retry", () => {
  it("tells a busy node from a final error", () => {
    expect(isTransientRpcError(http429)).toBe(true)
    expect(isTransientRpcError(new Error("Too Many Requests"))).toBe(true)
    expect(isTransientRpcError(Object.assign(new Error("limit"), { code: -32005 }))).toBe(true)
    expect(isTransientRpcError(new Error("wrapped", { cause: new Error("fetch failed") }))).toBe(true)
    expect(isTransientRpcError(new Error("execution reverted"))).toBe(false)
    expect(isTransientRpcError(new Error("insufficient funds for gas"))).toBe(false)
    // S7-03: a receipt that did not come was waited for six times, 120 s each, past the route's 300 s.
    expect(isTransientRpcError(new Error('Timed out while waiting for transaction with hash "0xab" to be confirmed.'))).toBe(false)
  })

  it("asks again with a doubling wait and gives up after the last try", async () => {
    const waits: number[] = []
    const sleep = async (ms: number) => void waits.push(ms)
    const action = vi.fn().mockRejectedValueOnce(http429).mockRejectedValueOnce(http429).mockResolvedValue("ok")
    expect(await withRetry(action, { sleep, baseDelayMs: 100 })).toBe("ok")
    expect(waits).toEqual([100, 200])
    const always = vi.fn().mockRejectedValue(http429)
    await expect(withRetry(always, { ...noWait, attempts: 3 })).rejects.toBe(http429)
    expect(always).toHaveBeenCalledTimes(3)
    const revert = vi.fn().mockRejectedValue(new Error("execution reverted"))
    await expect(withRetry(revert, noWait)).rejects.toThrow("execution reverted")
    expect(revert).toHaveBeenCalledTimes(1)
  })

  it("retries every read of a wrapped RPC", async () => {
    const request = vi.fn().mockRejectedValueOnce(http429).mockResolvedValue("0x1")
    expect(await retryingRpc({ request }, noWait).request({ method: "eth_chainId" })).toBe("0x1")
    expect(request).toHaveBeenCalledTimes(2)
  })

  it("counts a resent transaction the node already has as sent", async () => {
    const signed = "0x02f8aa" as Hex
    const hash = keccak256(signed)
    const known = vi.fn().mockRejectedValueOnce(http429).mockRejectedValueOnce(new Error("already known"))
    expect(await sendRawWithRetry({ request: known }, signed, noWait)).toBe(hash)
    const low = vi.fn().mockRejectedValueOnce(http429).mockRejectedValueOnce(new Error("nonce too low"))
    expect(await sendRawWithRetry({ request: low }, signed, noWait)).toBe(hash)
    // On the first try, "nonce too low" is another transaction's: an error.
    const first = vi.fn().mockRejectedValue(new Error("nonce too low"))
    await expect(sendRawWithRetry({ request: first }, signed, noWait)).rejects.toThrow("nonce too low")
  })
})
