import { afterEach, describe, expect, it, vi } from "vitest"
import { decodeFunctionData, getAddress, maxUint256, parseAbi, type Address, type Hex } from "viem"
import {
  cachedCapabilities,
  callModeOf,
  isBatchUnsupported,
  markBatchRefused,
  setCallModeProbe,
  supportsAtomicBatch,
  warnsOnMultiCallBatch,
  type CallMode,
} from "@/app/lib/routers/atomic-batch"
import {
  lpVaultNftPermit,
  NO_MANAGER_APPROVAL,
  NO_NFT_PERMIT,
  planLpVaultNftPermit,
  planSpokeManagerApproval,
  spokeManagerApproval,
} from "@/app/lib/routers/permits"
import { buildPull, ERC20_PERMIT_ABI, NO_PULL, planPullSteps, planRouterPull, type RouterCall, type RouterChain, type RouterWallet } from "@/app/lib/routers/pull"
import { AtomicBatchRefusedError, RouterCallRejectedError, sendRouterCall } from "@/app/lib/routers/send"
import {
  BATCHED_STEP,
  resetWalletStepProgress,
  walletStepProgress,
  walletStepStatuses,
  walletWindows,
  type WalletStep,
} from "@/app/lib/routers/wallet-steps"

const OWNER = getAddress("0x00000000000000000000000000000000000000c1")
const ROUTER = getAddress("0x00000000000000000000000000000000000000b1")
const PERMIT2 = getAddress("0x000000000022D473030F116dDEE9F6B43aC78BA3")
const GHO = getAddress("0x00000000000000000000000000000000000000e1")
const USDT = getAddress("0x00000000000000000000000000000000000000e2")
const SPOKE = getAddress("0x00000000000000000000000000000000000000f3")
const NPM = getAddress("0x00000000000000000000000000000000000000f4")
const VAULT = getAddress("0x00000000000000000000000000000000000000f5")
const ROUTER_CALL: RouterCall = { to: ROUTER, data: "0x1234" }
const HASH = `0x${"ab".repeat(32)}` as Hex
const SPOKE_ABI = parseAbi(["function setUserPositionManager(address positionManager, bool approve)"])
const NFT_ABI = parseAbi(["function approve(address to, uint256 tokenId)"])

/** A wallet with a call queue over a chain where each token has `router` and `permit2` allowances. */
function setup(
  mode: CallMode,
  allowances: Record<Address, { router: bigint; permit2?: bigint }> = {},
  opts: { manager?: boolean; changesAllowance?: boolean } = {},
) {
  const sentCalls: (readonly RouterCall[])[] = []
  const transactions: RouterCall[] = []
  const readContract = vi.fn(async ({ address, functionName, args }: { address: Address; functionName: string; args?: readonly unknown[] }) => {
    switch (functionName) {
      case "allowance":
        return args?.[1] === PERMIT2 ? (allowances[address]?.permit2 ?? 0n) : (allowances[address]?.router ?? 0n)
      case "isPositionManager":
        return opts.manager ?? false
      case "getApproved":
        return OWNER
      case "isApprovedForAll":
        return false
      case "targetKind":
        return 3
      case "approve":
        // `approve` asked as an eth_call: a token such as USDT reverts on changing a non-zero allowance.
        if (opts.changesAllowance) return true
        throw new Error("execution reverted")
      default:
        throw new Error(`${functionName} is not read when setup goes out as calls`)
    }
  })
  const chain = {
    readContract: readContract as never,
    latestBlockTimestamp: async () => 0n,
    call: vi.fn(async () => ({ ok: true as const, data: "0x" as Hex })),
    simulateCalls: vi.fn(async ({ calls }: { calls: readonly RouterCall[] }) => ({ ok: true as const, data: `0x0${calls.length}` as Hex })),
    estimateGas: vi.fn(async () => 100n),
    waitForReceipt: vi.fn(async () => ({ status: "success" as const, logs: [] })),
  } satisfies RouterChain
  const wallet: RouterWallet = {
    account: OWNER,
    chainId: 11155111,
    sendTransaction: vi.fn(async (call: RouterCall) => {
      transactions.push(call)
      return HASH
    }),
    signTypedData: vi.fn(async () => {
      throw new Error("a wallet with a call queue signs nothing")
    }),
    batch:
      mode === "atomic"
        ? {
            mode,
            queued: [],
            after: [],
            sendCalls: vi.fn(async (calls: readonly RouterCall[]) => {
              sentCalls.push(calls)
              return "batch-1"
            }),
            waitForCalls: vi.fn(async () => ({ status: "success" as const, hashes: [HASH] })),
          }
        : { mode, queued: [], after: [] },
  }
  return { chain, wallet, batch: wallet.batch!, sentCalls, transactions }
}

const decodedApprove = (call: RouterCall) => decodeFunctionData({ abi: ERC20_PERMIT_ABI, data: call.data }).args
const manager = (call: RouterCall) => decodeFunctionData({ abi: SPOKE_ABI, data: call.data }).args

afterEach(() => {
  resetWalletStepProgress()
  setCallModeProbe(undefined)
})

describe("setup as calls, never a signature", () => {
  it("queues an exact router approval of each short token's total and pulls nothing", async () => {
    const s = setup("atomic", { [GHO]: { router: 0n, permit2: maxUint256 } })
    const pull = await buildPull({
      chain: s.chain,
      wallet: s.wallet,
      spender: ROUTER,
      permit2: PERMIT2,
      legs: [
        { token: GHO, amount: 100n },
        { token: GHO, amount: 1n },
      ],
      deadline: 1n,
      oneApprovalPerToken: false,
    })
    expect(pull).toEqual(NO_PULL)
    expect(s.batch.queued.map((c) => c.to)).toEqual([GHO])
    expect(decodedApprove(s.batch.queued[0]!)).toEqual([ROUTER, 101n])
    expect(s.wallet.signTypedData).not.toHaveBeenCalled()
    expect(s.transactions).toEqual([])
  })

  it("never approves the maximum, and zeroes a non-zero allowance first (USDT)", async () => {
    const s = setup("atomic", { [USDT]: { router: 5n } })
    await buildPull({ chain: s.chain, wallet: s.wallet, spender: ROUTER, permit2: PERMIT2, legs: [{ token: USDT, amount: 10n }], deadline: 1n })
    expect(s.batch.queued.map(decodedApprove)).toEqual([
      [ROUTER, 0n],
      [ROUTER, 10n],
    ])
  })

  it("queues nothing when the router allowance already covers the legs", async () => {
    const s = setup("atomic", { [GHO]: { router: 500n } })
    await buildPull({ chain: s.chain, wallet: s.wallet, spender: ROUTER, permit2: PERMIT2, legs: [{ token: GHO, amount: 100n }], deadline: 1n })
    expect(s.batch.queued).toEqual([])
    expect(s.batch.after).toEqual([])
  })

  it("calls the Spoke's setUserPositionManager instead of its EIP-712 approval, revoked in the same atomic batch", async () => {
    const atomic = setup("atomic")
    expect(await spokeManagerApproval({ chain: atomic.chain, wallet: atomic.wallet, spoke: SPOKE, router: ROUTER, deadline: 1n })).toEqual(NO_MANAGER_APPROVAL)
    expect(atomic.batch.queued.map(manager)).toEqual([[ROUTER, true]])
    expect(atomic.batch.after.map(manager)).toEqual([[ROUTER, false]])
    expect(atomic.wallet.signTypedData).not.toHaveBeenCalled()

    // One by one, the approval stays, as a signed one does: later actions skip it.
    const sequential = setup("sequential")
    await spokeManagerApproval({ chain: sequential.chain, wallet: sequential.wallet, spoke: SPOKE, router: ROUTER, deadline: 1n })
    expect(sequential.batch.queued.map(manager)).toEqual([[ROUTER, true]])
    expect(sequential.batch.after).toEqual([])

    const listed = setup("atomic", {}, { manager: true })
    await spokeManagerApproval({ chain: listed.chain, wallet: listed.wallet, spoke: SPOKE, router: ROUTER, deadline: 1n })
    expect(listed.batch.queued).toEqual([])
  })

  it("approves the LP NFT for the LPVault instead of signing the manager's permit", async () => {
    const s = setup("atomic")
    const nft = await lpVaultNftPermit({ chain: s.chain, wallet: s.wallet, router: ROUTER, npm: NPM, tokenId: 7n, lpVault: VAULT, deadline: 1n })
    expect(nft).toEqual(NO_NFT_PERMIT)
    expect(s.batch.queued[0]!.to).toBe(NPM)
    expect(decodeFunctionData({ abi: NFT_ABI, data: s.batch.queued[0]!.data }).args).toEqual([VAULT, 7n])
    expect(s.wallet.signTypedData).not.toHaveBeenCalled()
  })
})

describe("one wallet window per action", () => {
  it("sends a first lend deposit as manager, exact approval, the router call and the revocation in one batch", async () => {
    const s = setup("atomic", { [GHO]: { router: 0n } })
    await spokeManagerApproval({ chain: s.chain, wallet: s.wallet, spoke: SPOKE, router: ROUTER, deadline: 1n })
    await buildPull({ chain: s.chain, wallet: s.wallet, spender: ROUTER, permit2: PERMIT2, legs: [{ token: GHO, amount: 100n }], deadline: 1n })
    const onSubmitted = vi.fn()
    const sent = await sendRouterCall({ chain: s.chain, wallet: s.wallet, call: ROUTER_CALL, onSubmitted })
    expect(s.sentCalls).toHaveLength(1)
    expect(s.sentCalls[0]!.map((c) => c.to)).toEqual([SPOKE, GHO, ROUTER, SPOKE])
    expect(manager(s.sentCalls[0]![0]!)).toEqual([ROUTER, true])
    expect(decodedApprove(s.sentCalls[0]![1]!)).toEqual([ROUTER, 100n])
    expect(manager(s.sentCalls[0]![3]!)).toEqual([ROUTER, false])
    expect(s.transactions).toEqual([])
    expect(s.wallet.signTypedData).not.toHaveBeenCalled()
    // Simulated as a whole up to the router call, whose return data is the result.
    expect(s.chain.simulateCalls).toHaveBeenCalledWith({ account: OWNER, calls: s.sentCalls[0]!.slice(0, 3) })
    expect(sent).toMatchObject({ hash: HASH, status: "success", result: "0x03" })
    expect(onSubmitted).toHaveBeenCalledWith(HASH)
    // Drained: a later call on the same wallet starts from an empty queue.
    expect(s.batch.queued).toEqual([])
    expect(s.batch.after).toEqual([])
    expect(walletStepStatuses([BATCHED_STEP], walletStepProgress())).toEqual(["done"])
  })

  it("records a batch still pending after the long wait as sent once, when the page following it learns its hash", async () => {
    const s = setup("atomic", { [GHO]: { router: 0n } })
    await buildPull({ chain: s.chain, wallet: s.wallet, spender: ROUTER, permit2: PERMIT2, legs: [{ token: GHO, amount: 100n }], deadline: 1n })
    vi.mocked(s.batch.waitForCalls!).mockImplementationOnce(async (_id, onPending) => {
      onPending?.(HASH)
      return { status: "success", hashes: [HASH] }
    })
    const onSubmitted = vi.fn()
    await sendRouterCall({ chain: s.chain, wallet: s.wallet, call: ROUTER_CALL, onSubmitted })
    expect(onSubmitted).toHaveBeenCalledTimes(1)
    expect(onSubmitted).toHaveBeenCalledWith(HASH)
  })

  it("sends a pledge as the NFT approval, the fee's exact approval and the pledge in one batch", async () => {
    const s = setup("atomic", { [GHO]: { router: 0n } })
    await lpVaultNftPermit({ chain: s.chain, wallet: s.wallet, router: ROUTER, npm: NPM, tokenId: 7n, lpVault: VAULT, deadline: 1n })
    await buildPull({ chain: s.chain, wallet: s.wallet, spender: ROUTER, permit2: PERMIT2, legs: [{ token: GHO, amount: 3n }], deadline: 1n })
    await sendRouterCall({ chain: s.chain, wallet: s.wallet, call: ROUTER_CALL })
    expect(s.sentCalls).toHaveLength(1)
    expect(s.sentCalls[0]!.map((c) => c.to)).toEqual([NPM, GHO, ROUTER])
    expect(s.transactions).toEqual([])
    expect(s.wallet.signTypedData).not.toHaveBeenCalled()
  })

  it("sends a plain transaction when nothing is queued", async () => {
    const s = setup("atomic")
    await sendRouterCall({ chain: s.chain, wallet: s.wallet, call: ROUTER_CALL })
    expect(s.sentCalls).toEqual([])
    expect(s.transactions).toEqual([{ ...ROUTER_CALL, gas: 125n }])
  })

  it("sends nothing when the batch simulation reverts", async () => {
    const s = setup("atomic")
    s.batch.queued.push({ to: GHO, data: "0x01" })
    s.chain.simulateCalls.mockResolvedValueOnce({ ok: false, error: new Error("revert") } as never)
    await expect(sendRouterCall({ chain: s.chain, wallet: s.wallet, call: ROUTER_CALL })).rejects.toBeInstanceOf(RouterCallRejectedError)
    expect(s.sentCalls).toEqual([])
    expect(s.transactions).toEqual([])
  })

  it("reports a reverted batch", async () => {
    const s = setup("atomic")
    s.batch.queued.push({ to: GHO, data: "0x01" })
    vi.mocked(s.batch.waitForCalls!).mockResolvedValueOnce({ status: "reverted", hashes: [HASH] })
    expect((await sendRouterCall({ chain: s.chain, wallet: s.wallet, call: ROUTER_CALL })).status).toBe("reverted")
  })

  it("sends the same calls one by one, with no signature, when the wallet turns the batch down as unsupported", async () => {
    const s = setup("atomic")
    const setupCall = { to: GHO, data: "0x01" as Hex }
    s.batch.queued.push(setupCall)
    vi.mocked(s.batch.sendCalls!).mockRejectedValueOnce(Object.assign(new Error("wrapped"), { cause: { code: 5700 } }))
    const sent = await sendRouterCall({ chain: s.chain, wallet: s.wallet, call: ROUTER_CALL })
    expect(s.transactions).toEqual([setupCall, { ...ROUTER_CALL, gas: 125n }])
    expect(sent.status).toBe("success")
    expect(s.wallet.signTypedData).not.toHaveBeenCalled()
  })

  it("does not fall back when the user rejects the batch", async () => {
    const s = setup("atomic")
    s.batch.queued.push({ to: GHO, data: "0x01" })
    vi.mocked(s.batch.sendCalls!).mockRejectedValueOnce(Object.assign(new Error("User rejected"), { code: 4001 }))
    await expect(sendRouterCall({ chain: s.chain, wallet: s.wallet, call: ROUTER_CALL })).rejects.toThrow("User rejected")
    expect(s.transactions).toEqual([])
  })

  it("without atomic batches, sends each setup call then the router call as transactions, after simulating them all", async () => {
    const s = setup("sequential", { [GHO]: { router: 0n } })
    await spokeManagerApproval({ chain: s.chain, wallet: s.wallet, spoke: SPOKE, router: ROUTER, deadline: 1n })
    await buildPull({ chain: s.chain, wallet: s.wallet, spender: ROUTER, permit2: PERMIT2, legs: [{ token: GHO, amount: 100n }], deadline: 1n })
    await sendRouterCall({ chain: s.chain, wallet: s.wallet, call: ROUTER_CALL })
    expect(s.chain.simulateCalls).toHaveBeenCalledTimes(1)
    expect(s.transactions.map((c) => c.to)).toEqual([SPOKE, GHO, ROUTER])
    expect(s.wallet.signTypedData).not.toHaveBeenCalled()
  })

  it("without atomic batches, approves nothing for a call that would revert", async () => {
    const s = setup("sequential")
    s.batch.queued.push({ to: GHO, data: "0x01" })
    s.chain.simulateCalls.mockResolvedValueOnce({ ok: false, error: new Error("revert") } as never)
    await expect(sendRouterCall({ chain: s.chain, wallet: s.wallet, call: ROUTER_CALL })).rejects.toBeInstanceOf(RouterCallRejectedError)
    expect(s.transactions).toEqual([])
  })
})

describe("planned wallet windows", () => {
  const reads = (router: bigint, isManager = false) =>
    vi.fn(async ({ functionName }: { functionName: string }) => {
      if (functionName === "allowance") return router
      if (functionName === "isPositionManager") return isManager
      if (functionName === "getApproved") return OWNER
      if (functionName === "isApprovedForAll") return false
      if (functionName === "targetKind") return 3
      throw new Error(functionName)
    }) as never

  const pullArgs = (calls: CallMode | null) => ({
    chain: { readContract: reads(0n) },
    owner: OWNER,
    chainId: 11155111,
    spender: ROUTER,
    permit2: PERMIT2,
    legs: [{ token: GHO, amount: 100n }],
    oneApprovalPerToken: false,
    calls,
  })

  it("plans an exact approval of this action only, never a signature, for a wallet with a call mode", async () => {
    for (const calls of ["atomic", "sequential"] as const) {
      const steps = await planPullSteps(pullArgs(calls))
      expect(steps).toEqual([{ kind: "approve", token: GHO }])
      expect(steps.some((step) => step.kind === "signature" || step.kind === "permit")).toBe(false)
    }
    const chain = { readContract: reads(0n) }
    expect(await planSpokeManagerApproval({ chain, owner: OWNER, spoke: SPOKE, router: ROUTER, calls: "atomic" })).toEqual([
      { kind: "approve", purpose: "manager" },
    ])
    expect(await planSpokeManagerApproval({ chain, owner: OWNER, spoke: SPOKE, router: ROUTER })).toEqual([{ kind: "signature", purpose: "manager" }])
    const nft = { chain, owner: OWNER, chainId: 11155111, router: ROUTER, npm: NPM, tokenId: 7n, lpVault: VAULT }
    expect(await planLpVaultNftPermit({ ...nft, calls: "atomic" })).toEqual([{ kind: "approve", token: NPM, purpose: "nft" }])
  })

  it("folds a plan with setup into one window for an atomic wallet, and keeps it for one without", async () => {
    expect(await planRouterPull(pullArgs("atomic"))).toEqual([{ ...BATCHED_STEP, setup: [{ kind: "approve", token: GHO }, { kind: "transaction" }] }])
    expect(await planRouterPull(pullArgs("sequential"))).toEqual([{ kind: "approve", token: GHO }, { kind: "transaction" }])
    const firstDeposit: WalletStep[] = [
      { kind: "approve", purpose: "manager" },
      { kind: "approve", token: GHO },
      { kind: "transaction" },
    ]
    expect(walletWindows(firstDeposit, "atomic")).toEqual([{ ...BATCHED_STEP, setup: firstDeposit }])
    expect(walletWindows([{ kind: "transaction" }], "atomic")).toEqual([{ kind: "transaction" }])
    expect(walletWindows(firstDeposit, null)).toEqual(firstDeposit)
  })
})

describe("which wallets batch", () => {
  it("batches when the wallet reports atomic supported or ready (EIP-7702 upgrade on first use)", () => {
    expect(supportsAtomicBatch({ atomic: { status: "supported" } })).toBe(true)
    expect(supportsAtomicBatch({ atomic: { status: "ready" } })).toBe(true)
    expect(supportsAtomicBatch({ atomic: { status: "unsupported" } })).toBe(false)
    expect(supportsAtomicBatch({})).toBe(false)
    expect(supportsAtomicBatch(undefined)).toBe(false)
  })

  it("treats EIP-5792 unsupported codes as one-by-one, anything else as a failure", () => {
    expect(isBatchUnsupported({ code: 4200 })).toBe(true)
    expect(isBatchUnsupported(Object.assign(new Error("x"), { cause: { code: 5760 } }))).toBe(true)
    expect(isBatchUnsupported({ code: 4001 })).toBe(false)
    expect(isBatchUnsupported(new Error("x"))).toBe(false)
  })

  it("sends Uniswap Extension a batch only for a Universal Router swap, which it shows without its multi-call warning", () => {
    const atomic = { atomic: { status: "supported" } }
    const uniswap = { id: "org.uniswap.app", name: "Uniswap Extension" }
    const metamask = { id: "io.metamask", name: "MetaMask" }
    expect(warnsOnMultiCallBatch(uniswap)).toBe(true)
    expect(warnsOnMultiCallBatch(metamask)).toBe(false)
    expect(callModeOf({ capabilities: atomic, connector: uniswap, kind: "action" })).toBe("sequential")
    expect(callModeOf({ capabilities: atomic, connector: uniswap, kind: "swap" })).toBe("atomic")
    expect(callModeOf({ capabilities: atomic, connector: metamask, kind: "action" })).toBe("atomic")
    // A wallet that cannot batch signs its setup, as before; Uniswap Extension sends it as calls, one at a time.
    expect(callModeOf({ capabilities: { atomic: { status: "unsupported" } }, connector: metamask, kind: "action" })).toBeNull()
    expect(callModeOf({ capabilities: null, connector: { id: "io.rabby", name: "Rabby Wallet" }, kind: "action" })).toBeNull()
    expect(callModeOf({ capabilities: null, connector: uniswap, kind: "action" })).toBe("sequential")
    expect(callModeOf({ capabilities: null, connector: uniswap, kind: "swap" })).toBe("sequential")
  })
})

describe("a batch the wallet turns down, and one-by-one sends", () => {
  it("leaves the manager's revocation out and lists the calls that now go one by one", async () => {
    const s = setup("atomic", { [GHO]: { router: 0n } })
    await spokeManagerApproval({ chain: s.chain, wallet: s.wallet, spoke: SPOKE, router: ROUTER, deadline: 1n })
    await buildPull({ chain: s.chain, wallet: s.wallet, spender: ROUTER, permit2: PERMIT2, legs: [{ token: GHO, amount: 100n }], deadline: 1n })
    expect(s.batch.after).toHaveLength(1)
    vi.mocked(s.batch.sendCalls!).mockRejectedValueOnce(Object.assign(new Error("unsupported"), { code: 5700 }))
    const sent = await sendRouterCall({ chain: s.chain, wallet: s.wallet, call: ROUTER_CALL })
    expect(sent.status).toBe("success")
    // The approval stays, as a signed one does.
    expect(s.transactions.map((c) => c.to)).toEqual([SPOKE, GHO, ROUTER])
    expect(manager(s.transactions[0]!)).toEqual([ROUTER, true])
    const log = walletStepProgress()
    const replan = log.find((event) => event.replan)?.replan
    expect(replan?.map((step) => step.kind)).toEqual(["approve", "approve", "transaction"])
    expect(walletStepStatuses([...replan!], log)).toEqual(["done", "done", "done"])
  })

  it("plans and sends without a batch once a wallet turned one down", async () => {
    const ask = vi.fn(async () => ({ atomic: { status: "supported" } }))
    const key = { connectorId: "io.example", account: OWNER, chainId: 11155111 }
    expect(supportsAtomicBatch(await cachedCapabilities(key, ask))).toBe(true)
    markBatchRefused(OWNER, 11155111)
    expect(supportsAtomicBatch(await cachedCapabilities(key, ask))).toBe(false)
    expect(ask).toHaveBeenCalledTimes(1)
  })

  it("asks again after a locked wallet or a turned-down request, never caching it as no batches", async () => {
    const ask = vi
      .fn<() => Promise<unknown>>()
      .mockRejectedValueOnce(Object.assign(new Error("User rejected the request."), { code: 4001 }))
      .mockRejectedValueOnce(Object.assign(new Error("Request timed out"), { code: -32603 }))
      .mockResolvedValue({ atomic: { status: "supported" } })
    const key = { connectorId: "io.example", account: OWNER, chainId: 11155111 }
    expect(await cachedCapabilities(key, ask)).toBeNull()
    expect(await cachedCapabilities(key, ask)).toBeNull()
    expect(supportsAtomicBatch(await cachedCapabilities(key, ask))).toBe(true)
    expect(supportsAtomicBatch(await cachedCapabilities(key, ask))).toBe(true)
    expect(ask).toHaveBeenCalledTimes(3)
  })

  it("caches a wallet whose method is missing by its code", async () => {
    const ask = vi.fn(async () => {
      throw Object.assign(new Error("x"), { code: -32601 })
    })
    const key = { connectorId: "io.example", account: OWNER, chainId: 5 }
    expect(await cachedCapabilities(key, ask)).toBeNull()
    expect(await cachedCapabilities(key, ask)).toBeNull()
    expect(ask).toHaveBeenCalledTimes(1)
  })

  it("remembers a refused batch across a reload of the tab", async () => {
    const store = new Map<string, string>()
    vi.stubGlobal("window", {
      sessionStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
      },
    })
    try {
      markBatchRefused(OWNER, 11155111)
      vi.resetModules()
      const fresh = await import("@/app/lib/routers/atomic-batch")
      const ask = vi.fn(async () => ({ atomic: { status: "supported" } }))
      const key = { connectorId: "io.example", account: OWNER, chainId: 11155111 }
      expect(fresh.supportsAtomicBatch(await fresh.cachedCapabilities(key, ask))).toBe(false)
      expect(ask).not.toHaveBeenCalled()
      expect(fresh.supportsAtomicBatch(await fresh.cachedCapabilities({ ...key, chainId: 1 }, ask))).toBe(true)
    } finally {
      setCallModeProbe(undefined)
      vi.unstubAllGlobals()
    }
  })

  it("asks a wallet without EIP-5792 for its capabilities once per session", async () => {
    const ask = vi.fn(async () => {
      throw new Error("wallet_getCapabilities is not supported")
    })
    const key = { connectorId: "io.example", account: OWNER, chainId: 1 }
    expect(await cachedCapabilities(key, ask)).toBeNull()
    expect(await cachedCapabilities(key, ask)).toBeNull()
    expect(ask).toHaveBeenCalledTimes(1)
  })

  it("reports each call one by one as the step the review planned: reset, approval and the position manager", async () => {
    const s = setup("sequential", { [USDT]: { router: 5n } })
    await spokeManagerApproval({ chain: s.chain, wallet: s.wallet, spoke: SPOKE, router: ROUTER, deadline: 1n })
    await buildPull({ chain: s.chain, wallet: s.wallet, spender: ROUTER, permit2: PERMIT2, legs: [{ token: USDT, amount: 10n }], deadline: 1n })
    await sendRouterCall({ chain: s.chain, wallet: s.wallet, call: ROUTER_CALL })
    const plan: WalletStep[] = [
      { kind: "approve", purpose: "manager" },
      { kind: "reset", token: USDT },
      { kind: "approve", token: USDT },
      { kind: "transaction" },
    ]
    expect(walletStepProgress().filter((event) => event.phase === "waiting")).toEqual([
      { kind: "approve", purpose: "manager", phase: "waiting" },
      { kind: "reset", token: USDT, phase: "waiting" },
      { kind: "approve", token: USDT, phase: "waiting" },
      { kind: "transaction", phase: "waiting" },
    ])
    expect(walletStepStatuses(plan, walletStepProgress())).toEqual(["done", "done", "done", "done"])
  })

  it("never sends a call that must land with the router call on its own", async () => {
    for (const mode of ["atomic", "sequential"] as const) {
      const s = setup(mode)
      s.batch.queued.push({ to: GHO, data: "0x01", atomicOnly: true })
      if (s.batch.sendCalls) vi.mocked(s.batch.sendCalls).mockRejectedValueOnce(Object.assign(new Error("unsupported"), { code: 5760 }))
      await expect(sendRouterCall({ chain: s.chain, wallet: s.wallet, call: ROUTER_CALL })).rejects.toBeInstanceOf(AtomicBatchRefusedError)
      expect(s.transactions).toEqual([])
      expect(s.batch.queued).toEqual([])
    }
  })
})

describe("allowance resets", () => {
  it("zeroes a non-zero allowance first only for a token that refuses to change it", async () => {
    const takes = setup("atomic", { [GHO]: { router: 5n } }, { changesAllowance: true })
    await buildPull({ chain: takes.chain, wallet: takes.wallet, spender: ROUTER, permit2: PERMIT2, legs: [{ token: GHO, amount: 10n }], deadline: 1n })
    expect(takes.batch.queued.map(decodedApprove)).toEqual([[ROUTER, 10n]])

    const plan = await planPullSteps({
      chain: takes.chain,
      owner: OWNER,
      chainId: 11155111,
      spender: ROUTER,
      permit2: PERMIT2,
      legs: [{ token: GHO, amount: 10n }],
      calls: "sequential",
    })
    expect(plan).toEqual([{ kind: "approve", token: GHO }])

    const refuses = setup("atomic", { [USDT]: { router: 5n } })
    await buildPull({ chain: refuses.chain, wallet: refuses.wallet, spender: ROUTER, permit2: PERMIT2, legs: [{ token: USDT, amount: 10n }], deadline: 1n })
    expect(refuses.batch.queued.map(decodedApprove)).toEqual([
      [ROUTER, 0n],
      [ROUTER, 10n],
    ])
  })
})
