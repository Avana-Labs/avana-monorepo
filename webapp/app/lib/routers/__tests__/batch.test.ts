import { afterEach, describe, expect, it, vi } from "vitest"
import { decodeFunctionData, getAddress, maxUint256, parseAbi, type Address, type Hex } from "viem"
import { isBatchUnsupported, supportsAtomicBatch } from "@/app/lib/routers/atomic-batch"
import { lpVaultNftPermit, NO_MANAGER_APPROVAL, NO_NFT_PERMIT, spokeManagerApproval } from "@/app/lib/routers/permits"
import { buildPull, ERC20_PERMIT_ABI, NO_PULL, type RouterCall, type RouterChain, type RouterWallet } from "@/app/lib/routers/pull"
import { RouterCallRejectedError, sendRouterCall } from "@/app/lib/routers/send"
import {
  BATCHED_STEP,
  batchedWalletSteps,
  resetWalletStepProgress,
  walletStepProgress,
  walletStepStatuses,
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

/** A batching wallet over a chain where each token has `router` allowance and `permit2` allowance. */
function setup(allowances: Record<Address, { router: bigint; permit2?: bigint }> = {}, opts: { manager?: boolean } = {}) {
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
      default:
        throw new Error(`${functionName} not read in batch mode`)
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
      throw new Error("a batching wallet signs nothing")
    }),
    batch: {
      queued: [],
      sendCalls: vi.fn(async (calls: readonly RouterCall[]) => {
        sentCalls.push(calls)
        return "batch-1"
      }),
      waitForCalls: vi.fn(async () => ({ status: "success" as const, hashes: [HASH] })),
    },
  }
  return { chain, wallet, batch: wallet.batch!, sentCalls, transactions }
}

const decodedApprove = (call: RouterCall) => decodeFunctionData({ abi: ERC20_PERMIT_ABI, data: call.data }).args

afterEach(() => resetWalletStepProgress())

describe("batch planner", () => {
  it("queues the router approval of each short token, exact totals by default, and pulls nothing", async () => {
    const s = setup({ [GHO]: { router: 0n, permit2: maxUint256 } })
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

  it("approves exactly the total with One approval per token (never max), and zeroes a non-zero allowance first (USDT)", async () => {
    const s = setup({ [USDT]: { router: 5n } })
    await buildPull({ chain: s.chain, wallet: s.wallet, spender: ROUTER, permit2: PERMIT2, legs: [{ token: USDT, amount: 10n }], deadline: 1n, oneApprovalPerToken: true })
    expect(s.batch.queued.map(decodedApprove)).toEqual([
      [ROUTER, 0n],
      [ROUTER, 10n],
    ])
    expect(s.batch.queued.map(decodedApprove).some(([, amount]) => amount === maxUint256)).toBe(false)
  })

  it("queues nothing when the router allowance already covers the legs", async () => {
    const s = setup({ [GHO]: { router: 500n } })
    await buildPull({ chain: s.chain, wallet: s.wallet, spender: ROUTER, permit2: PERMIT2, legs: [{ token: GHO, amount: 100n }], deadline: 1n, oneApprovalPerToken: false })
    expect(s.batch.queued).toEqual([])
    expect(s.batch.after ?? []).toEqual([])
  })

  it("queues the Spoke's setUserPositionManager instead of its signature, only when the router is not a manager yet", async () => {
    const fresh = setup()
    expect(await spokeManagerApproval({ chain: fresh.chain, wallet: fresh.wallet, spoke: SPOKE, router: ROUTER, deadline: 1n })).toEqual(NO_MANAGER_APPROVAL)
    expect(fresh.batch.queued).toHaveLength(1)
    expect(fresh.batch.queued[0]!.to).toBe(SPOKE)
    expect(decodeFunctionData({ abi: SPOKE_ABI, data: fresh.batch.queued[0]!.data }).args).toEqual([ROUTER, true])

    const listed = setup({}, { manager: true })
    await spokeManagerApproval({ chain: listed.chain, wallet: listed.wallet, spoke: SPOKE, router: ROUTER, deadline: 1n })
    expect(listed.batch.queued).toEqual([])
  })

  it("queues the LP NFT's approval of the LPVault instead of the manager's permit", async () => {
    const s = setup()
    const nft = await lpVaultNftPermit({ chain: s.chain, wallet: s.wallet, router: ROUTER, npm: NPM, tokenId: 7n, lpVault: VAULT, deadline: 1n })
    expect(nft).toEqual(NO_NFT_PERMIT)
    expect(s.batch.queued[0]!.to).toBe(NPM)
    expect(decodeFunctionData({ abi: NFT_ABI, data: s.batch.queued[0]!.data }).args).toEqual([VAULT, 7n])
  })

  it("orders a first lend deposit as manager, approval, the router call, then the manager's revocation, in one wallet prompt", async () => {
    const s = setup({ [GHO]: { router: 0n } })
    await spokeManagerApproval({ chain: s.chain, wallet: s.wallet, spoke: SPOKE, router: ROUTER, deadline: 1n })
    await buildPull({ chain: s.chain, wallet: s.wallet, spender: ROUTER, permit2: PERMIT2, legs: [{ token: GHO, amount: 100n }], deadline: 1n, oneApprovalPerToken: false })
    const onSubmitted = vi.fn()
    const sent = await sendRouterCall({ chain: s.chain, wallet: s.wallet, call: ROUTER_CALL, onSubmitted })
    expect(s.sentCalls).toHaveLength(1)
    expect(s.sentCalls[0]!.map((c) => c.to)).toEqual([SPOKE, GHO, ROUTER, SPOKE])
    // No standing permission: the router is set as position manager, then revoked after the call.
    const managerAbi = parseAbi(["function setUserPositionManager(address positionManager, bool approve)"])
    const manager = (c: { data: Hex }) => decodeFunctionData({ abi: managerAbi, data: c.data }).args
    expect(manager(s.sentCalls[0]![0]!)).toEqual([ROUTER, true])
    expect(manager(s.sentCalls[0]![3]!)).toEqual([ROUTER, false])
    expect(decodedApprove(s.sentCalls[0]![1]!)).toEqual([ROUTER, 100n])
    expect(s.transactions).toEqual([])
    expect(sent).toMatchObject({ hash: HASH, status: "success", result: "0x03" })
    expect(onSubmitted).toHaveBeenCalledWith(HASH)
    expect(s.chain.waitForReceipt).toHaveBeenCalledWith(HASH)
    // Drained: a later call on the same wallet starts from an empty queue.
    expect(s.batch.queued).toEqual([])
    const log = walletStepProgress()
    expect(walletStepStatuses([BATCHED_STEP], log)).toEqual(["done"])
  })
})

describe("sendRouterCall with a batching wallet", () => {
  it("sends a plain transaction when nothing is queued", async () => {
    const s = setup()
    await sendRouterCall({ chain: s.chain, wallet: s.wallet, call: ROUTER_CALL })
    expect(s.sentCalls).toEqual([])
    expect(s.transactions).toEqual([{ ...ROUTER_CALL, gas: 125n }])
  })

  it("sends nothing when the batch simulation reverts", async () => {
    const s = setup()
    s.batch.queued.push({ to: GHO, data: "0x01" })
    s.chain.simulateCalls.mockResolvedValueOnce({ ok: false, error: new Error("revert") } as never)
    await expect(sendRouterCall({ chain: s.chain, wallet: s.wallet, call: ROUTER_CALL })).rejects.toBeInstanceOf(RouterCallRejectedError)
    expect(s.sentCalls).toEqual([])
  })

  it("leaves the simulation to the wallet when the node cannot simulate a batch", async () => {
    const s = setup()
    s.batch.queued.push({ to: GHO, data: "0x01" })
    s.chain.simulateCalls.mockResolvedValueOnce(null as never)
    const sent = await sendRouterCall({ chain: s.chain, wallet: s.wallet, call: ROUTER_CALL })
    expect(s.sentCalls).toHaveLength(1)
    expect(sent.result).toBe("0x")
  })

  it("reports a reverted batch", async () => {
    const s = setup()
    s.batch.queued.push({ to: GHO, data: "0x01" })
    vi.mocked(s.batch.waitForCalls).mockResolvedValueOnce({ status: "reverted", hashes: [HASH] })
    expect((await sendRouterCall({ chain: s.chain, wallet: s.wallet, call: ROUTER_CALL })).status).toBe("reverted")
  })

  it("falls back to one transaction per call when the wallet turns the batch down as unsupported", async () => {
    const s = setup()
    const setupCall = { to: GHO, data: "0x01" as Hex }
    s.batch.queued.push(setupCall)
    vi.mocked(s.batch.sendCalls).mockRejectedValueOnce(Object.assign(new Error("wrapped"), { cause: { code: 5700 } }))
    const sent = await sendRouterCall({ chain: s.chain, wallet: s.wallet, call: ROUTER_CALL })
    expect(s.transactions).toEqual([setupCall, { ...ROUTER_CALL, gas: 125n }])
    expect(sent.status).toBe("success")
  })

  it("does not fall back when the user rejects the batch", async () => {
    const s = setup()
    s.batch.queued.push({ to: GHO, data: "0x01" })
    vi.mocked(s.batch.sendCalls).mockRejectedValueOnce(Object.assign(new Error("User rejected"), { code: 4001 }))
    await expect(sendRouterCall({ chain: s.chain, wallet: s.wallet, call: ROUTER_CALL })).rejects.toThrow("User rejected")
    expect(s.transactions).toEqual([])
  })
})

describe("atomic batch capability", () => {
  it("batches when the wallet reports atomic supported or ready (EIP-7702 upgrade on first use)", () => {
    expect(supportsAtomicBatch({ atomic: { status: "supported" } })).toBe(true)
    expect(supportsAtomicBatch({ atomic: { status: "ready" } })).toBe(true)
    expect(supportsAtomicBatch({ atomic: { status: "unsupported" } })).toBe(false)
    expect(supportsAtomicBatch({})).toBe(false)
    expect(supportsAtomicBatch(undefined)).toBe(false)
  })

  it("treats EIP-5792 unsupported codes as a fallback, anything else as a failure", () => {
    expect(isBatchUnsupported({ code: 4200 })).toBe(true)
    expect(isBatchUnsupported(Object.assign(new Error("x"), { cause: { code: 5760 } }))).toBe(true)
    expect(isBatchUnsupported({ code: 4001 })).toBe(false)
    expect(isBatchUnsupported(new Error("x"))).toBe(false)
  })
})

describe("batchedWalletSteps", () => {
  it("folds a plan with setup steps into the one batched prompt", () => {
    const firstDeposit: WalletStep[] = [
      { kind: "signature", purpose: "manager" },
      { kind: "approve", token: GHO, oneTime: true },
      { kind: "signature" },
      { kind: "transaction" },
    ]
    expect(batchedWalletSteps(firstDeposit)).toEqual([BATCHED_STEP])
    expect(batchedWalletSteps([{ kind: "transaction" }])).toEqual([{ kind: "transaction" }])
  })
})
