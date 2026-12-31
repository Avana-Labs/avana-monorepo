import { describe, expect, it, vi } from "vitest"
import { BATCH_OVERHEAD_GAS_UNITS, TRANSACTION_BASE_GAS, callsGasUnits, captureWallet, liveActionGasUnits } from "../live-gas"
import { buildPull, type RouterCall, type RouterChain } from "../pull"
import { CallsCapturedError, sendRouterCall } from "../send"

const ACCOUNT = "0x00000000000000000000000000000000000000a1" as const
const ROUTER = "0x00000000000000000000000000000000000000b2" as const
const TOKEN = "0x00000000000000000000000000000000000000c3" as const
const PERMIT2 = "0x00000000000000000000000000000000000000d4" as const

/** A chain whose allowances are all zero, simulating each call at the given gas. */
function chainOf(gasByCall: bigint[] | null, estimates: (bigint | null)[] = []): RouterChain {
  let estimate = 0
  return {
    readContract: vi.fn(async ({ functionName }: { functionName: string }) => (functionName === "allowance" ? 0n : true)),
    latestBlockTimestamp: vi.fn(async () => 1_000n),
    call: vi.fn(async () => ({ ok: true as const, data: "0x" as const })),
    simulateCalls: vi.fn(async () =>
      gasByCall ? { ok: true as const, data: "0x" as const, gasUsed: gasByCall.reduce((a, b) => a + b, 0n), gasUsedByCall: gasByCall } : null,
    ),
    estimateGas: vi.fn(async () => estimates[estimate++] ?? null),
    settlePending: vi.fn(async () => undefined),
    waitForReceipt: vi.fn(),
  } as unknown as RouterChain
}

/** An action's send path as the app's are: its pull built for the wallet, then one router call. */
async function depositPath(chain: RouterChain, wallet: Parameters<typeof sendRouterCall>[0]["wallet"]) {
  await buildPull({ chain, wallet, spender: ROUTER, permit2: PERMIT2, legs: [{ token: TOKEN, amount: 5n }], deadline: 2_000n })
  return sendRouterCall({ chain, wallet, call: { to: ROUTER, data: "0x1234" } })
}

describe("the calls an action would send", () => {
  it("are handed over in the order the wallet would get them, and nothing reaches the wallet", async () => {
    const chain = chainOf([46_000n, 300_000n])
    const { wallet, calls } = captureWallet(ACCOUNT, 11155111)
    const send = vi.spyOn(wallet, "sendTransaction")
    const sign = vi.spyOn(wallet, "signTypedData")

    await expect(depositPath(chain, wallet)).rejects.toBeInstanceOf(CallsCapturedError)

    const sent = calls() as RouterCall[]
    expect(sent).toHaveLength(2)
    // The exact approval of the router first, then the router call itself.
    expect(sent[0]!.to).toBe(TOKEN)
    expect(sent[1]).toEqual({ to: ROUTER, data: "0x1234" })
    expect(send).not.toHaveBeenCalled()
    expect(sign).not.toHaveBeenCalled()
    // Nothing waited on the wallet's pending sends or simulated for a send.
    expect(chain.settlePending).not.toHaveBeenCalled()
    expect(chain.call).not.toHaveBeenCalled()
  })

  it("include the calls a batch sends after the router call", async () => {
    const { wallet, calls } = captureWallet(ACCOUNT, 1)
    wallet.batch!.after.push({ to: TOKEN, data: "0x00" })
    await expect(sendRouterCall({ chain: chainOf([1n]), wallet, call: { to: ROUTER, data: "0x12" } })).rejects.toBeInstanceOf(CallsCapturedError)
    expect(calls()).toEqual([
      { to: ROUTER, data: "0x12" },
      { to: TOKEN, data: "0x00" },
    ])
  })
})

describe("the gas of those calls", () => {
  const calls: RouterCall[] = [
    { to: TOKEN, data: "0x01" },
    { to: ROUTER, data: "0x02" },
  ]

  it("pays the base cost once in a batched window, plus the window's own overhead", async () => {
    const units = await callsGasUnits(chainOf([46_000n, 300_000n]), ACCOUNT, calls, true)
    expect(units).toBe(46_000 + 300_000 - TRANSACTION_BASE_GAS + BATCH_OVERHEAD_GAS_UNITS)
  })

  it("pays each call in full when they go one by one", async () => {
    expect(await callsGasUnits(chainOf([46_000n, 300_000n]), ACCOUNT, calls, false)).toBe(346_000)
  })

  it("is one transaction's gas for a single call, with no window overhead", async () => {
    expect(await callsGasUnits(chainOf([210_000n]), ACCOUNT, [calls[1]!], true)).toBe(210_000)
  })

  it("is estimated call by call on a node that cannot simulate a batch", async () => {
    expect(await callsGasUnits(chainOf(null, [50_000n, 320_000n]), ACCOUNT, calls, false)).toBe(370_000)
  })

  it("is unknown when a call cannot be estimated, so the usual figure shows", async () => {
    expect(await callsGasUnits(chainOf(null, [50_000n, null]), ACCOUNT, calls, false)).toBeNull()
  })

  it("is unknown when the batch reverts in simulation", async () => {
    const chain = chainOf([1n])
    vi.mocked(chain.simulateCalls!).mockResolvedValue({ ok: false, error: new Error("reverted") })
    expect(await callsGasUnits(chain, ACCOUNT, calls, true)).toBeNull()
  })

  it("is never a zero or an impossible figure", async () => {
    expect(await callsGasUnits(chainOf([0n, 300_000n]), ACCOUNT, calls, false)).toBeNull()
    expect(await callsGasUnits(chainOf([10_000_000_000n]), ACCOUNT, [calls[0]!], false)).toBeNull()
    expect(await callsGasUnits(chainOf([1n]), ACCOUNT, [], false)).toBeNull()
  })
})

describe("an action's live gas", () => {
  it("runs the action's own send path, captures its calls and reads their gas on its chain", async () => {
    const chain = chainOf([46_000n, 300_000n])
    const units = await liveActionGasUnits({
      account: ACCOUNT,
      run: async (wallet) => depositPath(chain, await wallet(11155111)),
      chain: (chainId) => (chainId === 11155111 ? chain : null),
      callMode: async () => "atomic",
    })
    expect(units).toBe(346_000 - TRANSACTION_BASE_GAS + BATCH_OVERHEAD_GAS_UNITS)
    expect(chain.simulateCalls).toHaveBeenCalledWith({ account: ACCOUNT, calls: expect.arrayContaining([{ to: ROUTER, data: "0x1234" }]) })
  })

  it("counts every call in full for a wallet that does not batch", async () => {
    const chain = chainOf([46_000n, 300_000n])
    const units = await liveActionGasUnits({
      account: ACCOUNT,
      run: async (wallet) => depositPath(chain, await wallet(1)),
      chain: () => chain,
      callMode: async () => null,
    })
    expect(units).toBe(346_000)
  })

  it("is unknown when the path stops before it would send (a refusal, a step sent on its own)", async () => {
    const units = await liveActionGasUnits({
      account: ACCOUNT,
      run: async (wallet) => {
        const sender = await wallet(1)
        await sender.sendTransaction({ to: TOKEN, data: "0x" })
      },
      chain: () => chainOf([1n]),
      callMode: async () => "atomic",
    })
    expect(units).toBeNull()
  })

  it("is unknown when the path never asks for a wallet", async () => {
    expect(await liveActionGasUnits({ account: ACCOUNT, run: async () => undefined, chain: () => chainOf([1n]), callMode: async () => null })).toBeNull()
  })
})
