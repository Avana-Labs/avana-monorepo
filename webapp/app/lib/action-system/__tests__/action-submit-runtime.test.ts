import { describe, expect, it, vi } from "vitest"
import { runActionSubmitFlow } from "@/app/lib/action-system/action-submit-runtime"

describe("runActionSubmitFlow", () => {
  it("advances through allowance, wallet sign, and processing stages", async () => {
    vi.useFakeTimers()
    const stages: string[] = []
    const onStage = (stage: string) => stages.push(stage)

    const promise = runActionSubmitFlow({
      simulated: true,
      needsAllowance: true,
      onStage,
      execute: async () => ({
        receipt: { status: "success", hash: "sim-test" },
      }),
    })

    await vi.runAllTimersAsync()
    const result = await promise

    expect(stages).toEqual([
      "approve_allowance",
      "wallet_sign",
      "processing",
      "submitted",
      "confirmed",
      "refreshing_position",
      "reconciled",
    ])
    expect(result.receipt.hash).toBe("sim-test")
    vi.useRealTimers()
  })

  it("rejects when execute() never settles instead of hanging on 'processing' (regression: M-8)", async () => {
    vi.useFakeTimers()
    const stages: string[] = []
    const promise = runActionSubmitFlow({
      simulated: false,
      timeoutMs: 50,
      onStage: (stage: string) => stages.push(stage),
      // Simulates a stalled Convex socket / dropped connection mid-submit.
      execute: () => new Promise<{ receipt: { status: string } }>(() => {}),
    })
    const expectation = expect(promise).rejects.toThrow(/timed out/i)
    await vi.advanceTimersByTimeAsync(60)
    await expectation
    // It reached processing (so the caller can move that stage to error), not hung silently.
    expect(stages).toContain("processing")
    vi.useRealTimers()
  })

  it("keeps a signing on-chain action pending beyond the simulated action deadline", async () => {
    vi.useFakeTimers()
    try {
      const onStage = vi.fn()
      let confirm!: (result: { receipt: { status: string } }) => void
      const receipt = new Promise<{ receipt: { status: string } }>((resolve) => { confirm = resolve })
      const result = runActionSubmitFlow({ simulated: false, timeoutMs: 0, onStage, execute: () => receipt })
      await vi.advanceTimersByTimeAsync(31_000)
      expect(onStage).toHaveBeenLastCalledWith("processing")
      confirm({ receipt: { status: "success" } })
      await expect(result).resolves.toEqual({ receipt: { status: "success" } })
      expect(onStage).toHaveBeenLastCalledWith("reconciled")
    } finally {
      vi.useRealTimers()
    }
  })
})

describe("a send still pending after the long wait", () => {
  it("goes back to Review while it is held, and on to the receipt once it lands", async () => {
    const { beginSend, endSend, holdSend, tieSend } = await import("@/app/lib/routers/held-send")
    let follow: { follower?: { id: number } } = {}
    const stages: string[] = []
    let land: () => void = () => {}
    const promise = runActionSubmitFlow({
      simulated: false,
      timeoutMs: 0,
      onStage: (stage) => stages.push(stage),
      execute: (given) =>
        new Promise<{ receipt: { status: string; hash: string } }>((resolve) => {
          follow = given
          land = () => resolve({ receipt: { status: "success", hash: "0x01" } })
        }),
    })
    await Promise.resolve()
    // The action's wallet ties its send to the follower the flow handed down.
    tieSend({ hash: "0x01" }, follow.follower!)
    const ticket = beginSend({ hash: "0x01", chainId: 11155111 })
    expect(holdSend(ticket)).toBe(true)
    expect(stages.at(-1)).toBe("review")
    endSend(ticket)
    expect(stages.at(-1)).toBe("processing")
    land()
    await promise
    expect(stages).toEqual(["wallet_sign", "processing", "review", "processing", "confirmed", "refreshing_position", "reconciled"])
    // Nothing follows a send once the action is done: a later one says still pending instead.
    tieSend({ hash: "0x02" }, follow.follower!)
    expect(holdSend(beginSend({ hash: "0x02" }))).toBe(false)
  })
})
