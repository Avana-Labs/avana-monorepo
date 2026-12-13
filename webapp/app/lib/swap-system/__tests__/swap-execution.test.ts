import { decodeFunctionData, getAddress, maxUint256, parseAbi, type Address, type Hex } from "viem"
import { describe, expect, it, vi } from "vitest"
import type { QuoteResults } from "@cowprotocol/cow-sdk"
import type { CowHook, CowOrderQuote, CowQuoteParams, CowToken } from "@/app/lib/swap-system/providers/cow-swap"
import { unsupportedSwapQuote, type SwapQuote } from "@/app/lib/swap-system/quote-types"
import { isUserRejection } from "@/app/lib/routers/user-rejection"
import {
  COW_ORDER_POLL_MS,
  ETH_FLOW_ABI,
  acceptRequote,
  cowOrderUrl,
  isContractWallet,
  orderBody,
  sendSwap,
  type CowOrderClient,
  type CowOrderState,
  type SwapChain,
  type SwapExecutionDeps,
  type SwapWallet,
} from "@/app/lib/swap-system/swap-execution"

const A = (n: number) => getAddress(`0x${n.toString(16).padStart(40, "0")}`)
const USER = A(500)
const RELAYER = getAddress("0xC92E8bdf79f0507f65a392b0ab4667716BFE0110")
const ETH_FLOW = getAddress("0xbA3cB449bD2B4ADddBc894D8697F5170800EAdeC")
const SETTLEMENT = getAddress("0x9008D19f58AAbD9eD0D60971565AA8510560ab41")
const USDC: CowToken = { symbol: "USDC", address: A(10), decimals: 6, isNative: false }
const WETH: CowToken = { symbol: "WETH", address: A(11), decimals: 18, isNative: false }
const ETH: CowToken = { symbol: "ETH", address: "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE", decimals: 18, isNative: true }
const SIG = `0x${"11".repeat(32)}${"22".repeat(32)}1b` as Hex
const UID = `0x${"ab".repeat(56)}`
const SETTLEMENT_TX = `0x${"5e".repeat(32)}` as Hex

/** A kept CoW quote selling `sellAmount` of `sell` for at least `minOut` of WETH, bound to `owner`. */
function kept(opts: { sell?: CowToken; owner?: Address; minOut?: bigint; appData?: string } = {}): CowOrderQuote {
  const sell = opts.sell ?? USDC
  const sellAmount = sell.isNative ? 10n ** 18n : 1_000_000_000n
  const minOut = opts.minOut ?? 330_000_000_000_000_000n
  const params: CowQuoteParams = { chainId: 1, owner: opts.owner ?? USER, sell, buy: WETH, amount: sellAmount, slippageBps: 50, partnerFee: { volumeBps: 10, recipient: A(99) } }
  const results = {
    tradeParameters: { owner: params.owner },
    amountsAndCosts: { afterSlippage: { sellAmount, buyAmount: minOut } },
    orderToSign: {
      sellToken: sell.address,
      buyToken: WETH.address,
      receiver: params.owner,
      sellAmount: sellAmount.toString(),
      buyAmount: minOut.toString(),
      validTo: 2_000,
      appData: `0x${"aa".repeat(32)}`,
      feeAmount: "0",
      kind: "sell",
      partiallyFillable: false,
      sellTokenBalance: "erc20",
      buyTokenBalance: "erc20",
    },
    orderTypedData: { domain: { name: "Gnosis Protocol", version: "v2", chainId: 1, verifyingContract: SETTLEMENT }, primaryType: "Order", types: { Order: [] }, message: {} },
    quoteResponse: { id: 7 },
    appDataInfo: { fullAppData: opts.appData ?? '{"appCode":"avana-swap"}', appDataKeccak256: `0x${"aa".repeat(32)}` },
  } as unknown as QuoteResults
  return { params, results }
}

function quote(over: Partial<SwapQuote> = {}): SwapQuote {
  const base = unsupportedSwapQuote({ walletId: USER, chainId: 1, inputAssetId: "usdc", outputAssetId: "weth", inputAmount: 1_000, slippageBps: 50 })
  return { ...base, id: "q1", status: "valid", provider: "CoW Protocol", estimatedOutputAmount: 0.333, expiresAt: Date.now() + 60_000, ...over }
}

function fakeChain(opts: { allowance?: bigint; permit?: boolean; code?: Hex; status?: "success" | "reverted"; approveSimulates?: boolean } = {}) {
  const chain: SwapChain = {
    readContract: vi.fn(async ({ functionName }: { functionName: string }) => {
      if (functionName === "allowance") return opts.allowance ?? 0n
      if (opts.permit && functionName === "eip712Domain") return ["0x0f", "USD Coin", "2", 1n, USDC.address, `0x${"00".repeat(32)}`, []]
      if (opts.permit && functionName === "nonces") return 0n
      throw new Error(`no ${functionName}`)
    }) as never,
    latestBlockTimestamp: async () => 1_000n,
    call: vi.fn(async () => (opts.approveSimulates === false ? { ok: false as const, error: new Error("revert") } : { ok: true as const, data: "0x" as Hex })),
    waitForReceipt: async () => ({ status: opts.status ?? "success", logs: [] }),
    getCode: async () => opts.code,
  }
  return chain
}

function fakeWallet() {
  const sendTransaction = vi.fn(async (_call: { to: Address; data: Hex; value?: bigint }) => `0x${"01".repeat(32)}` as Hex)
  const signTypedData = vi.fn(async (_request: { primaryType: string; message: Record<string, unknown> }) => SIG)
  const wallet: SwapWallet = { account: USER, chainId: 1, sendTransaction, signTypedData }
  return { wallet, sendTransaction, signTypedData }
}

function fakeCow(states: (CowOrderState | null)[] = [{ status: "fulfilled", executedBuyAmount: "333500000000000000" }]) {
  let read = 0
  const cow = {
    contracts: vi.fn(async () => ({ vaultRelayer: RELAYER, ethFlow: ETH_FLOW, settlement: SETTLEMENT })),
    submitOrder: vi.fn(async (_chainId: number, _order: unknown, _signature: string) => UID),
    uploadAppData: vi.fn(async () => {}),
    ethFlowOrder: vi.fn(async () => ({ orderId: UID, call: { to: ETH_FLOW, data: "0xeth" as Hex, value: 10n ** 18n } })),
    preSignCall: vi.fn(async () => ({ to: SETTLEMENT, data: "0xpresign" as Hex })),
    order: vi.fn(async () => states[Math.min(read++, states.length - 1)] ?? null),
    settlementTransaction: vi.fn(async () => SETTLEMENT_TX),
  } satisfies CowOrderClient
  return cow
}

function deps(
  chain: SwapChain,
  wallet: SwapWallet | null,
  cow: CowOrderClient,
  order: CowOrderQuote | undefined = kept(),
  requote: (q: CowOrderQuote, change: { owner: Address; preHooks?: readonly CowHook[] }) => Promise<CowOrderQuote> = async (_q, change) => ({
    ...kept({ owner: change.owner, appData: change.preHooks ? "hooked" : "plain" }),
  }),
): SwapExecutionDeps & { sleep: ReturnType<typeof vi.fn>; requote: ReturnType<typeof vi.fn> } {
  const requoteFn = vi.fn(requote)
  const sleep = vi.fn(async () => {})
  return {
    chainId: 1,
    chain,
    wallet: async () => wallet,
    provider: { orderQuote: () => order, requote: requoteFn },
    cow,
    sleep,
    requote: requoteFn,
    now: () => 1_000_000,
    newId: () => "swap-1",
    recordIntent: async () => {},
  }
}

describe("sending a swap as a CoW order", () => {
  it("signs the quoted order with EIP-712 when the VaultRelayer has the allowance, and follows it to its fill", async () => {
    const chain = fakeChain({ allowance: maxUint256 })
    const { wallet, signTypedData, sendTransaction } = fakeWallet()
    const cow = fakeCow([null, { status: "open", executedBuyAmount: "0" }, { status: "fulfilled", executedBuyAmount: "333500000000000000" }])
    const d = deps(chain, wallet, cow)
    const record = await sendSwap(d, quote(), USER)

    expect(sendTransaction).not.toHaveBeenCalled()
    expect(signTypedData).toHaveBeenCalledTimes(1)
    expect(signTypedData.mock.calls[0]![0].primaryType).toBe("Order")
    const [, body, signature] = cow.submitOrder.mock.calls[0]!
    expect(signature).toBe(SIG)
    expect(body).toMatchObject({ from: USER, signingScheme: "eip712", quoteId: 7, appData: '{"appCode":"avana-swap"}', appDataHash: `0x${"aa".repeat(32)}` })
    expect(d.sleep).toHaveBeenCalledTimes(2)
    expect(d.sleep).toHaveBeenCalledWith(COW_ORDER_POLL_MS)
    expect(record).toMatchObject({
      status: "confirmed",
      orderId: UID,
      orderUrl: `https://explorer.cow.fi/orders/${UID}`,
      swapTransactionHash: SETTLEMENT_TX,
      outputAmount: 0.3335,
    })
  })

  it("gives the allowance by an EIP-2612 permit pre-hook, quoted again with the hook, and sends no transaction", async () => {
    const chain = fakeChain({ allowance: 0n, permit: true })
    const { wallet, signTypedData, sendTransaction } = fakeWallet()
    const cow = fakeCow()
    const d = deps(chain, wallet, cow)
    const record = await sendSwap(d, quote(), USER)

    expect(record.status).toBe("confirmed")
    expect(sendTransaction).not.toHaveBeenCalled()
    expect(signTypedData.mock.calls.map((c) => c[0].primaryType)).toEqual(["Permit", "Order"])
    expect(signTypedData.mock.calls[0]![0].message).toMatchObject({ owner: USER, spender: RELAYER, value: 1_000_000_000n })
    const hook = d.requote.mock.calls[0]![1].preHooks![0] as CowHook
    expect(hook.target).toBe(USDC.address)
    const permit = decodeFunctionData({ abi: parseAbi(["function permit(address,address,uint256,uint256,uint8,bytes32,bytes32)"]), data: hook.callData })
    expect(permit.args.slice(0, 3)).toEqual([USER, RELAYER, 1_000_000_000n])
    expect(cow.submitOrder.mock.calls[0]![1]).toMatchObject({ appData: "hooked" })
  })

  it("approves the VaultRelayer for exactly the sell amount, never unlimited, for a token without a permit", async () => {
    const chain = fakeChain({ allowance: 0n })
    const { wallet, sendTransaction } = fakeWallet()
    const record = await sendSwap(deps(chain, wallet, fakeCow()), quote(), USER)
    expect(sendTransaction).toHaveBeenCalledTimes(1)
    const call = sendTransaction.mock.calls[0]![0]
    expect(call.to).toBe(USDC.address)
    expect(decodeFunctionData({ abi: parseAbi(["function approve(address,uint256)"]), data: call.data }).args).toEqual([RELAYER, 1_000_000_000n])
    expect(record).toMatchObject({ status: "confirmed", approvalTransactionHash: `0x${"01".repeat(32)}` })
  })

  it("resets a non-zero allowance first when the token refuses to change it", async () => {
    const chain = fakeChain({ allowance: 5n, approveSimulates: false })
    const { wallet, sendTransaction } = fakeWallet()
    await sendSwap(deps(chain, wallet, fakeCow()), quote(), USER)
    const amounts = sendTransaction.mock.calls.map((c) => decodeFunctionData({ abi: parseAbi(["function approve(address,uint256)"]), data: c[0].data }).args[1])
    expect(amounts).toEqual([0n, 1_000_000_000n])
  })

  it("sends a batching wallet's approval and the order's pre-signature as one batch, with no signature", async () => {
    const chain = fakeChain({ allowance: 5n })
    const { wallet, signTypedData, sendTransaction } = fakeWallet()
    const sendCalls = vi.fn(async (_calls: readonly { to: Address; data: Hex }[]) => "batch-1")
    wallet.batch = { queued: [], sendCalls, waitForCalls: async () => ({ status: "success", hashes: [`0x${"02".repeat(32)}`] }) }
    const cow = fakeCow()
    const record = await sendSwap(deps(chain, wallet, cow), quote(), USER)
    expect(signTypedData).not.toHaveBeenCalled()
    expect(sendTransaction).not.toHaveBeenCalled()
    expect(cow.submitOrder.mock.calls[0]![1]).toMatchObject({ signingScheme: "presign" })
    const calls = sendCalls.mock.calls[0]![0]
    expect(calls.map((c) => c.to)).toEqual([USDC.address, USDC.address, SETTLEMENT])
    const approve = parseAbi(["function approve(address,uint256)"])
    expect(calls.slice(0, 2).map((c) => decodeFunctionData({ abi: approve, data: c.data }).args)).toEqual([
      [RELAYER, 0n],
      [RELAYER, 1_000_000_000n],
    ])
    expect(record).toMatchObject({ status: "confirmed", orderTransactionHash: `0x${"02".repeat(32)}` })
  })

  it("posts a smart-contract wallet's order as PRESIGN and sets the pre-signature on chain", async () => {
    const chain = fakeChain({ allowance: maxUint256, code: "0x6080" })
    const { wallet, signTypedData, sendTransaction } = fakeWallet()
    const cow = fakeCow()
    const record = await sendSwap(deps(chain, wallet, cow), quote(), USER)
    expect(signTypedData).not.toHaveBeenCalled()
    expect(cow.submitOrder.mock.calls[0]![1]).toMatchObject({ signingScheme: "presign" })
    expect(cow.submitOrder.mock.calls[0]![2]).toBe(USER)
    expect(sendTransaction.mock.calls[0]![0]).toEqual({ to: SETTLEMENT, data: "0xpresign" })
    expect(record).toMatchObject({ status: "confirmed", orderTransactionHash: `0x${"01".repeat(32)}` })
  })

  it("sells native ETH through EthFlow with the amount as value, its appData uploaded first", async () => {
    const chain = fakeChain()
    const { wallet, signTypedData, sendTransaction } = fakeWallet()
    const cow = fakeCow()
    const record = await sendSwap(deps(chain, wallet, cow, kept({ sell: ETH })), quote({ inputAssetId: "eth" }), USER)
    expect(chain.readContract).not.toHaveBeenCalled()
    expect(signTypedData).not.toHaveBeenCalled()
    expect(cow.uploadAppData).toHaveBeenCalledTimes(1)
    expect(sendTransaction.mock.calls[0]![0]).toEqual({ to: ETH_FLOW, data: "0xeth", value: 10n ** 18n })
    expect(record).toMatchObject({ status: "confirmed", orderId: UID })
  })

  it("quotes a guest's quote again for the wallet, and refuses it when the minimum dropped more than 0.5 %", async () => {
    const chain = fakeChain({ allowance: maxUint256 })
    const { wallet } = fakeWallet()
    const guest = kept({ owner: A(0) })
    const d = deps(chain, wallet, fakeCow(), guest)
    expect((await sendSwap(d, quote(), USER)).status).toBe("confirmed")
    expect(d.requote.mock.calls[0]![1]).toEqual({ owner: USER })

    const worse = deps(chain, wallet, fakeCow(), guest, async () => kept({ minOut: 320_000_000_000_000_000n }))
    expect(await sendSwap(worse, quote(), USER)).toMatchObject({ status: "failed", failureReason: "The quote changed. Review the updated amount before continuing." })
    expect(() => acceptRequote(kept(), kept({ minOut: 329_000_000_000_000_000n }))).not.toThrow()
  })

  it("reports a cancelled or expired order, and stops reading after the order's validTo", async () => {
    const chain = fakeChain({ allowance: maxUint256 })
    const { wallet } = fakeWallet()
    expect((await sendSwap(deps(chain, wallet, fakeCow([{ status: "cancelled", executedBuyAmount: "0" }])), quote(), USER)).status).toBe("failed")
    const late = deps(chain, wallet, fakeCow([{ status: "open", executedBuyAmount: "0" }]))
    late.now = () => 3_000_000
    expect(await sendSwap(late, quote(), USER)).toMatchObject({ status: "expired", orderId: UID })
  })

  it("never sends an expired quote, a quote it no longer holds, or without a wallet", async () => {
    const chain = fakeChain()
    const { wallet } = fakeWallet()
    expect((await sendSwap(deps(chain, wallet, fakeCow()), quote({ expiresAt: 0 }), USER)).status).toBe("expired")
    expect((await sendSwap({ ...deps(chain, wallet, fakeCow()), provider: { orderQuote: () => undefined, requote: vi.fn() } }, quote(), USER)).status).toBe("failed")
    expect((await sendSwap(deps(chain, null, fakeCow()), quote(), USER)).failureReason).toBe("Connect a wallet to swap.")
  })

  it("reports a rejected signature as rejected and a reverted transaction as failed", async () => {
    const chain = fakeChain({ allowance: maxUint256 })
    const { wallet, signTypedData } = fakeWallet()
    signTypedData.mockRejectedValueOnce(Object.assign(new Error("denied"), { code: 4001 }))
    expect((await sendSwap(deps(chain, wallet, fakeCow()), quote(), USER)).status).toBe("rejected")
    const reverted = fakeChain({ allowance: 0n, status: "reverted" })
    expect(await sendSwap(deps(reverted, fakeWallet().wallet, fakeCow()), quote(), USER)).toMatchObject({ status: "failed", failureReason: "Swap transaction reverted." })
  })
})

describe("CoW order helpers", () => {
  it("builds the order book body of a quote for either scheme", () => {
    const { results } = kept()
    expect(orderBody(results, USER, "presign")).toMatchObject({ from: USER, signingScheme: "presign", sellAmount: "1000000000", receiver: USER })
  })

  it("treats a delegated EIP-7702 account as a key, and contract code as a smart-contract wallet", async () => {
    expect(await isContractWallet({ getCode: async () => undefined }, USER)).toBe(false)
    expect(await isContractWallet({ getCode: async () => `0xef0100${"12".repeat(20)}` as Hex }, USER)).toBe(false)
    expect(await isContractWallet({ getCode: async () => "0x6080" }, USER)).toBe(true)
  })

  it("links the order on CoW Explorer for the chains it knows", () => {
    expect(cowOrderUrl(11155111, "0x1")).toBe("https://explorer.cow.fi/sepolia/orders/0x1")
    expect(cowOrderUrl(31337, "0x1")).toBeUndefined()
  })

  it("encodes EthFlow's createOrder", () => {
    expect(ETH_FLOW_ABI[0].name).toBe("createOrder")
  })

  it("recognises a wallet rejection anywhere in the cause chain", () => {
    expect(isUserRejection({ name: "UserRejectedRequestError" })).toBe(true)
    expect(isUserRejection({ cause: { code: 4001 } })).toBe(true)
    expect(isUserRejection(new Error("x"))).toBe(false)
  })
})
