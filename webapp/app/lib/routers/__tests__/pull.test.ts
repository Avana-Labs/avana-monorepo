import { describe, expect, it, vi } from "vitest"
import { decodeFunctionData, domainSeparator, getAddress, maxUint256, type Address, type Hex, type TypedDataDomain } from "viem"
import { buildPull, eip712DomainOf, ERC20_PERMIT_ABI, NO_PULL, planRouterPull, type RouterWallet } from "@/app/lib/routers/pull"
import {
  resetWalletStepProgress,
  walletStepProgress,
  walletStepStatuses,
  type WalletStep,
} from "@/app/lib/routers/wallet-steps"
import { lpVaultNftPermit, NO_NFT_PERMIT, spokeManagerApproval } from "@/app/lib/routers/permits"
import { RouterCallRejectedError, sendRouterCall } from "@/app/lib/routers/send"

const OWNER = getAddress("0x00000000000000000000000000000000000000c1")
const ROUTER = getAddress("0x00000000000000000000000000000000000000b1")
const PERMIT2 = getAddress("0x000000000022D473030F116dDEE9F6B43aC78BA3")
const USDC = getAddress("0x00000000000000000000000000000000000000e1")
const USDT = getAddress("0x00000000000000000000000000000000000000e2")
const SIG = `0x${"11".repeat(32)}${"22".repeat(32)}1c` as Hex
const usdcDomain: TypedDataDomain = { name: "USD Coin", version: "2", chainId: 1, verifyingContract: USDC }

type Token = { router: bigint; permit2: bigint; permit?: boolean }

function setup(tokens: Record<Address, Token>) {
  const sent: { to: Address; data: Hex }[] = []
  const signed: { primaryType: string; domain: TypedDataDomain; message: Record<string, unknown> }[] = []
  const chain = {
    readContract: vi.fn(async ({ address, functionName, args }: { address: Address; functionName: string; args?: readonly unknown[] }) => {
      const token = tokens[address]!
      switch (functionName) {
        case "allowance":
          return args?.[1] === PERMIT2 ? token.permit2 : token.router
        case "DOMAIN_SEPARATOR":
          if (!token.permit) throw new Error("none")
          return domainSeparator({ domain: usdcDomain })
        case "eip712Domain":
          throw new Error("none")
        case "name":
          return "USD Coin"
        case "version":
          return "2"
        case "nonces":
          return 6n
        default:
          throw new Error(functionName)
      }
    }) as never,
    waitForReceipt: async () => ({ status: "success" as const, logs: [] }),
  }
  const wallet: RouterWallet = {
    account: OWNER,
    chainId: 1,
    sendTransaction: async (call) => {
      sent.push(call)
      return `0x${"ab".repeat(32)}`
    },
    signTypedData: async (request) => {
      signed.push(request as never)
      return SIG
    },
  }
  return { chain, wallet, sent, signed }
}

const pull = (s: ReturnType<typeof setup>, legs: { token: Address; amount: bigint }[]) =>
  buildPull({ chain: s.chain, wallet: s.wallet, spender: ROUTER, permit2: PERMIT2, legs, deadline: 1_600n, nonce: () => 9n })

describe("buildPull", () => {
  it("with one approval per token, approves the router for exactly the call's total (never max) and sends the call with no signature", async () => {
    const s = setup({ [USDC]: { router: 0n, permit2: 10n ** 9n }, [USDT]: { router: 3n, permit2: 0n } })
    const legs = [{ token: USDC, amount: 100n }, { token: USDT, amount: 5n }]
    const result = await buildPull({ chain: s.chain, wallet: s.wallet, spender: ROUTER, permit2: PERMIT2, legs, deadline: 1_600n, oneApprovalPerToken: true })
    expect(result).toBe(NO_PULL)
    expect(s.signed).toEqual([])
    // USDC: approve(router, 100), never max; USDT holds a non-zero router allowance, so it is reset to zero first.
    const approvals = s.sent.map((call) => ({ to: call.to, args: decodeFunctionData({ abi: ERC20_PERMIT_ABI, data: call.data }).args }))
    expect(approvals).toEqual([
      { to: USDC, args: [ROUTER, 100n] },
      { to: USDT, args: [ROUTER, 0n] },
      { to: USDT, args: [ROUTER, 5n] },
    ])
    const steps = await planRouterPull({ chain: s.chain, owner: OWNER, chainId: 1, spender: ROUTER, permit2: PERMIT2, legs: [{ token: USDC, amount: 100n }], oneApprovalPerToken: true })
    expect(steps.map((step) => step.kind)).toEqual(["approve", "transaction"])
  })

  it("needs nothing for a call with no non-zero leg, or when the router already has the allowance", async () => {
    const s = setup({ [USDC]: { router: 10n ** 9n, permit2: 0n } })
    expect(await pull(s, [{ token: USDC, amount: 0n }])).toBe(NO_PULL)
    expect(await pull(s, [{ token: USDC, amount: 100n }, { token: USDC, amount: 1n }])).toBe(NO_PULL)
    expect(s.signed).toEqual([])
  })

  it("signs one Permit2 batch over every non-zero leg in order when Permit2 holds the allowances", async () => {
    const s = setup({ [USDC]: { router: 0n, permit2: 10n ** 9n }, [USDT]: { router: 0n, permit2: 10n ** 9n } })
    const result = await pull(s, [{ token: USDC, amount: 100n }, { token: USDT, amount: 0n }, { token: USDT, amount: 5n }])
    expect(result.permit2).toEqual({ permitted: [{ token: USDC, amount: 100n }, { token: USDT, amount: 5n }], nonce: 9n, deadline: 1_600n })
    expect(result.signature).toBe(SIG)
    expect(s.signed).toHaveLength(1)
    expect(s.signed[0]).toMatchObject({ primaryType: "PermitBatchTransferFrom", domain: { name: "Permit2", chainId: 1, verifyingContract: PERMIT2 } })
    expect(s.signed[0]!.message).toMatchObject({ spender: ROUTER, nonce: 9n, deadline: 1_600n })
  })

  it("signs the token's own EIP-2612 permit for exactly the call's total when Permit2 has no allowance", async () => {
    const s = setup({ [USDC]: { router: 0n, permit2: 0n, permit: true } })
    const result = await pull(s, [{ token: USDC, amount: 100n }, { token: USDC, amount: 1n }])
    expect(result.permit2.permitted).toEqual([])
    expect(result.permits).toEqual([{ token: USDC, value: 101n, deadline: 1_600n, v: 28, r: `0x${"11".repeat(32)}`, s: `0x${"22".repeat(32)}` }])
    expect(s.signed[0]).toMatchObject({ primaryType: "Permit", domain: usdcDomain, message: { owner: OWNER, spender: ROUTER, value: 101n, nonce: 6n } })
    expect(s.sent).toEqual([])
  })

  it("approves Permit2 once for good (the maximum) for a token without EIP-2612 (resetting a non-zero allowance first), then signs", async () => {
    const s = setup({ [USDT]: { router: 0n, permit2: 3n } })
    const result = await pull(s, [{ token: USDT, amount: 100n }])
    const approvals = s.sent.map((tx) => decodeFunctionData({ abi: ERC20_PERMIT_ABI, data: tx.data }).args)
    expect(s.sent.map((tx) => tx.to)).toEqual([USDT, USDT])
    expect(approvals).toEqual([[PERMIT2, 0n], [PERMIT2, maxUint256]])
    expect(result.permit2.permitted).toEqual([{ token: USDT, amount: 100n }])
  })
})

const plan = (s: ReturnType<typeof setup>, legs: { token: Address; amount: bigint }[]) =>
  planRouterPull({
    chain: s.chain,
    owner: OWNER,
    chainId: 1,
    spender: ROUTER,
    permit2: PERMIT2,
    legs,
    symbolOf: (token) => (token === USDT ? "USDT" : "USDC"),
  })

describe("planRouterPull", () => {
  it("predicts the prompts buildPull asks for, in order, without sending or signing", async () => {
    const cases: [Record<Address, Token>, { token: Address; amount: bigint }[], WalletStep[]][] = [
      [{ [USDC]: { router: 10n ** 9n, permit2: 0n } }, [{ token: USDC, amount: 100n }], [{ kind: "transaction" }]],
      [{ [USDC]: { router: 0n, permit2: 10n ** 9n } }, [{ token: USDC, amount: 100n }], [{ kind: "signature" }, { kind: "transaction" }]],
      [
        { [USDC]: { router: 0n, permit2: 0n, permit: true } },
        [{ token: USDC, amount: 100n }],
        [{ kind: "permit", token: USDC, symbol: "USDC" }, { kind: "transaction" }],
      ],
      [
        { [USDT]: { router: 0n, permit2: 3n } },
        [{ token: USDT, amount: 100n }, { token: USDT, amount: 1n }],
        [
          { kind: "reset", token: USDT, symbol: "USDT", oneTime: true },
          { kind: "approve", token: USDT, symbol: "USDT", oneTime: true },
          { kind: "signature" },
          { kind: "transaction" },
        ],
      ],
    ]
    for (const [tokens, legs, expected] of cases) {
      const s = setup(tokens)
      expect(await plan(s, legs)).toEqual(expected)
      expect(s.sent).toEqual([])
      expect(s.signed).toEqual([])
    }
  })

  it("matches what buildPull then sends, and buildPull reports each prompt as it happens", async () => {
    const s = setup({ [USDT]: { router: 0n, permit2: 3n } })
    const steps = await plan(s, [{ token: USDT, amount: 100n }])
    resetWalletStepProgress()
    await pull(s, [{ token: USDT, amount: 100n }])
    expect(s.sent).toHaveLength(2)
    expect(s.signed).toHaveLength(1)
    expect(walletStepStatuses(steps, walletStepProgress())).toEqual(["done", "done", "done", "pending"])
    resetWalletStepProgress()
  })
})

describe("walletStepStatuses", () => {
  it("moves the first matching step through waiting and done, ignoring unplanned prompts", () => {
    const steps: WalletStep[] = [{ kind: "approve", token: USDT, oneTime: true }, { kind: "signature" }, { kind: "transaction" }]
    expect(
      walletStepStatuses(steps, [
        { kind: "approve", token: USDT, phase: "waiting" },
        { kind: "approve", token: USDT, phase: "done" },
        { kind: "reset", token: USDC, phase: "waiting" },
        { kind: "signature", phase: "waiting" },
      ]),
    ).toEqual(["done", "waiting", "pending"])
  })
})

describe("EIP-712 domains", () => {
  it("finds a token's domain by its DOMAIN_SEPARATOR, and none without one or a report", async () => {
    const s = setup({ [USDC]: { router: 0n, permit2: 0n, permit: true }, [USDT]: { router: 0n, permit2: 0n } })
    expect(await eip712DomainOf(s.chain, USDC, 1)).toEqual(usdcDomain)
    expect(await eip712DomainOf(s.chain, USDT, 1)).toBeNull()
  })
})

describe("signatures besides the pull", () => {
  it("skips the NFT permit when the LPVault is approved, and asks for the manager permit otherwise", async () => {
    const vault = getAddress("0x00000000000000000000000000000000000000f1")
    const npm = getAddress("0x00000000000000000000000000000000000000f2")
    const reads = (approved: Address) =>
      vi.fn(async ({ functionName }: { functionName: string }) => {
        switch (functionName) {
          case "getApproved":
            return approved
          case "isApprovedForAll":
            return false
          case "targetKind":
            return 3
          case "positions":
            return 2n
          case "DOMAIN_SEPARATOR":
            return domainSeparator({ domain: { name: "Uniswap V3 Positions NFT-V1", version: "1", chainId: 1, verifyingContract: npm } })
          case "eip712Domain":
            throw new Error("none")
          case "name":
            return "Uniswap V3 Positions NFT-V1"
          case "version":
            throw new Error("none")
          default:
            throw new Error(functionName)
        }
      })
    const s = setup({})
    const args = { wallet: s.wallet, router: ROUTER, npm, tokenId: 12n, lpVault: vault, deadline: 1_600n }
    const none = await lpVaultNftPermit({ ...args, chain: { readContract: reads(vault) as never, waitForReceipt: s.chain.waitForReceipt } })
    expect(none).toBe(NO_NFT_PERMIT)
    const permit = await lpVaultNftPermit({ ...args, chain: { readContract: reads(OWNER) as never, waitForReceipt: s.chain.waitForReceipt } })
    expect(permit).toEqual({ manager: npm, deadline: 1_600n, nonce: 0n, signature: SIG })
    expect(s.signed[0]!.message).toEqual({ spender: vault, tokenId: 12n, nonce: 2n, deadline: 1_600n })
  })

  it("asks for the Spoke position-manager approval only when the router is not yet approved", async () => {
    const spoke = getAddress("0x00000000000000000000000000000000000000f3")
    const s = setup({})
    const read = (approved: boolean) =>
      vi.fn(async ({ functionName }: { functionName: string }) => {
        if (functionName === "isPositionManager") return approved
        if (functionName === "nonces") return 1n
        throw new Error(functionName)
      }) as never
    expect((await spokeManagerApproval({ chain: { readContract: read(true) }, wallet: s.wallet, spoke, router: ROUTER, deadline: 1n })).signature).toBe("0x")
    const approval = await spokeManagerApproval({ chain: { readContract: read(false) }, wallet: s.wallet, spoke, router: ROUTER, deadline: 1n })
    expect(approval).toEqual({ nonce: 1n, deadline: 1n, signature: SIG })
    expect(s.signed[0]).toMatchObject({ primaryType: "SetUserPositionManagers", domain: { name: "Spoke", version: "1", verifyingContract: spoke } })
  })
})

describe("sendRouterCall", () => {
  it("simulates first and sends nothing the chain refuses", async () => {
    const s = setup({})
    const call = { to: ROUTER, data: "0x12" as Hex }
    const refusing = { readContract: vi.fn() as never, latestBlockTimestamp: async () => 0n, call: async () => ({ ok: false as const, error: new Error("x") }), waitForReceipt: s.chain.waitForReceipt }
    await expect(sendRouterCall({ chain: refusing, wallet: s.wallet, call })).rejects.toBeInstanceOf(RouterCallRejectedError)
    expect(s.sent).toEqual([])
    const onSubmitted = vi.fn()
    const sent = await sendRouterCall({ chain: { ...refusing, call: async () => ({ ok: true as const, data: "0xaa" as Hex }) }, wallet: s.wallet, call, onSubmitted })
    expect(sent).toMatchObject({ status: "success", result: "0xaa" })
    expect(s.sent).toEqual([call])
    expect(onSubmitted).toHaveBeenCalledWith(sent.hash)
  })
})
