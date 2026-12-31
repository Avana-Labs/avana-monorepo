import { avanaBorrowRouterAbi } from "@avana/protocol/abis"
import { decodeFunctionData, encodeAbiParameters, encodeEventTopics, getAddress, parseAbi, type Address, type Hex, type Log } from "viem"
import { describe, expect, it, vi } from "vitest"
import {
  executeBorrowOnChain,
  pickCovering,
  type BorrowChain,
  type BorrowWallet,
} from "@/app/lib/borrow-system/chain-execution"
import type { ChainBorrowRefs, PledgeableLp } from "@/app/lib/borrow-system/chain-refs"
import type { TransactionIntent } from "@/app/lib/borrow-system/contracts"
import { emptyBorrowSystemState } from "@/app/lib/borrow-system/market-hydration"
import { RAY } from "@/app/lib/borrow-system/model"
import { REVERT_UNKNOWN } from "@/app/lib/routers/revert-reason"
import { DEFAULT_FEE_RULES } from "@/convex/lib/fees"

const WALLET = getAddress("0x00000000000000000000000000000000000000c1")
const ADAPTER = getAddress("0x00000000000000000000000000000000000000d2")
const VAULT = getAddress("0x00000000000000000000000000000000000000e3")
const RISK = getAddress("0x00000000000000000000000000000000000000d4")
const USDC = getAddress("0x00000000000000000000000000000000000000e1")
const WETH = getAddress("0x00000000000000000000000000000000000000e4")
const NPM = getAddress("0x00000000000000000000000000000000000000e2")
const SPOKE = getAddress("0x00000000000000000000000000000000000000aa")
const PROXY = getAddress("0x00000000000000000000000000000000000000bb")
const BORROW_ROUTER = getAddress("0x00000000000000000000000000000000000000b1")
const ACTION_ROUTER = getAddress("0x00000000000000000000000000000000000000a1")
const PERMIT2 = getAddress("0x000000000022D473030F116dDEE9F6B43aC78BA3")
const KEY_A = `0x${"0".repeat(62)}0a` as const
const KEY_B = `0x${"0".repeat(62)}0b` as const
const HASH = `0x${"ab".repeat(32)}` as const
const SIG = `0x${"11".repeat(32)}${"22".repeat(32)}1b` as const

const market = {
  chainId: 31337,
  integrationId: 1,
  marketId: "7",
  spoke: SPOKE,
  poolSlug: "weth-usdc-30",
  vaultDecimals: 18,
  tokens: [WETH, USDC],
  tokenSymbols: ["WETH", "USDC"],
  tokenDecimals: [18, 6],
}
const refs: ChainBorrowRefs = {
  wallet: WALLET,
  adapters: [{ chainId: 31337, integrationId: 1, aaveAdapter: ADAPTER, lpVault: VAULT, riskModule: RISK }],
  accounts: [{ chainId: 31337, integrationId: 1, marketId: "7", spoke: SPOKE, proxy: PROXY, poolSlug: "weth-usdc-30" }],
  markets: [market],
  tokenPrices: [{ chainId: 31337, token: USDC.toLowerCase(), priceUsd8: "100000000" }],
  debtReserves: [{ chainId: 31337, spoke: SPOKE, reserveId: "1", asset: USDC, assetSlug: "usdc", decimals: 6, priceUsd8: "100000000" }],
}

const lp = (tokenId: bigint, valueUsd6: bigint, positionKey: Hex = KEY_A): PledgeableLp => ({
  chainId: 31337,
  marketId: "7",
  integrationId: 1,
  positionKey,
  npm: NPM,
  tokenId,
  lpVault: VAULT,
  valueUsd6,
})

type Opts = {
  reverted?: boolean
  simulationFails?: boolean
  routerAllowance?: bigint
  permit2Allowance?: bigint
  nftApproved?: boolean
  lps?: PledgeableLp[]
  balance?: bigint
}

function harness(opts: Opts = {}) {
  const sent: { to: Address; data: Hex; value?: bigint }[] = []
  const signed: { primaryType: string; message: Record<string, unknown> }[] = []
  const reads = vi.fn(async ({ functionName, args }: { functionName: string; args?: readonly unknown[] }) => {
    switch (functionName) {
      case "getUserAccountData":
        // $100,000 collateral, $10,000 debt.
        return { totalCollateralValue: 100_000n * 10n ** 26n, totalDebtValueRay: 10_000n * 10n ** 26n * RAY, healthFactor: 8n * 10n ** 18n, avgCollateralFactor: 0n }
      case "getUserTotalDebt":
        return 10_000_000_000n
      case "balanceOf":
        return opts.balance ?? 50_000_000_000n
      case "allowance":
        return args?.[1] === PERMIT2 ? (opts.permit2Allowance ?? 0n) : (opts.routerAllowance ?? 0n)
      case "positionInfo":
        return [`0x${"0".repeat(64)}`, -100, 100, 1_000n]
      case "routeOf":
        return 7n
      case "previewCredit":
        return 50_000n * 10n ** 18n
      case "positionsOf":
        return [KEY_B]
      case "getPosition":
        return { account: PROXY, marketId: 7n, liquidity: 1_000n, credit: 100_000n * 10n ** 18n }
      case "removeLiquidity":
        return [50_000n * 10n ** 18n, 10n ** 18n, 2_000_000_000n]
      case "withdraw":
        return 0n
      case "collectFees":
        return [[5n * 10n ** 16n], [120_000_000n]]
      case "getApproved":
        return opts.nftApproved ? VAULT : getAddress("0x0000000000000000000000000000000000000000")
      case "isApprovedForAll":
        return false
      case "targetKind":
        return 3
      case "positions":
        return 4n
      case "DOMAIN_SEPARATOR":
        throw new Error("no domain")
      case "eip712Domain":
        return ["0x0f", "Uniswap V3 Positions NFT-V1", "1"]
      default:
        throw new Error(`unexpected read ${functionName}`)
    }
  })
  const chain: BorrowChain = {
    readContract: reads as never,
    latestBlockTimestamp: async () => 1_000n,
    call: async () => (opts.simulationFails ? { ok: false, error: new Error("revert") } : { ok: true, data: "0x" }),
    waitForReceipt: async () => ({ status: opts.reverted ? "reverted" : "success", logs: [] }),
  }
  const wallet: BorrowWallet = {
    account: WALLET,
    chainId: 31337,
    sendTransaction: async (call) => {
      sent.push(call)
      return HASH
    },
    signTypedData: async (request) => {
      signed.push(request)
      return SIG
    },
  }
  const state = emptyBorrowSystemState(WALLET)
  state.markets["weth-usdc-30"] = {
    riskConfig: { collateralFactorWad: 8n * 10n ** 17n, liquidationThresholdWad: 85n * 10n ** 16n },
    snapshot: { lpTokenPriceUsd6: 1_000_000n },
  } as never
  state.accounts[WALLET]!.debtPositions.push({
    id: "debt:31337:7:1",
    assetId: "usdc",
    baseAssetId: "usdc",
    spokeId: SPOKE,
    marketId: "weth-usdc-30",
    debtSharesUsd6: 10_000_000_000n,
    debtIndexRay: RAY,
    borrowRateWad: 0n,
    principalBorrowedUsd6: 10_000_000_000n,
  })
  state.accounts[WALLET]!.collateralPositions.push({ id: "collateral:31337:7", marketId: "weth-usdc-30", positionKey: KEY_B } as never)
  state.accounts[WALLET]!.rewardPositions.push({ id: "reward-1", marketId: "weth-usdc-30", positionKey: KEY_B, claimableUsd6: 1n } as never)
  const onConfirmed = vi.fn()
  const deps = {
    refs: (w: string) => (w === WALLET ? refs : null),
    lps: () => opts.lps ?? [],
    chain: () => chain,
    wallet: async () => wallet,
    state: () => state,
    routers: () => ({ chainId: 31337, borrowRouter: BORROW_ROUTER, actionRouter: ACTION_ROUTER, permit2: PERMIT2 }),
    onConfirmed,
    rules: DEFAULT_FEE_RULES,
    now: () => 5,
    permit2Nonce: () => 9n,
  }
  return { deps, sent, signed, onConfirmed }
}

const intent = (over: Partial<TransactionIntent>): TransactionIntent => ({
  id: "intent-1",
  actionType: "borrow",
  walletId: WALLET,
  amountUsd6: 0n,
  requestedAt: 0,
  simulated: false,
  ...over,
})

const routerCall = (sent: { to: Address; data: Hex }[]) => {
  expect(sent.filter((c) => c.to === BORROW_ROUTER)).toHaveLength(1)
  return decodeFunctionData({ abi: avanaBorrowRouterAbi, data: sent.find((c) => c.to === BORROW_ROUTER)!.data })
}

describe("executeBorrowOnChain through the borrow router", () => {
  it("borrows in one transaction with the fee taken from the amount drawn, no signature", async () => {
    const { deps, sent, signed, onConfirmed } = harness()
    const r = await executeBorrowOnChain(deps, intent({ marketId: "weth-usdc-30", assetId: "usdc", amountUsd6: 1_200_000_000n }))
    expect(r.result).toMatchObject({ status: "success", hash: HASH, feeIncluded: true })
    expect(sent).toHaveLength(1)
    expect(signed).toEqual([])
    const call = routerCall(sent)
    expect(call.functionName).toBe("borrow")
    expect(call.args).toEqual([ADAPTER, 7n, 1n, 1_200_000_000n, 1_200_000n])
    expect(onConfirmed).toHaveBeenCalledTimes(1)
  })

  it("repays with one Permit2 signature for the amount and the fee when Permit2 holds the allowance", async () => {
    const { deps, sent, signed } = harness({ permit2Allowance: 2n ** 255n })
    const r = await executeBorrowOnChain(deps, intent({ actionType: "repay", debtPositionId: "debt:31337:7:1", amountUsd6: 2_000_000_000n }))
    expect(r.result.status).toBe("success")
    expect(sent).toHaveLength(1)
    expect(signed.map((s) => s.primaryType)).toEqual(["PermitBatchTransferFrom"])
    const call = routerCall(sent)
    expect(call.functionName).toBe("repay")
    const [adapter, marketId, reserveId, amount, fee, pull] = call.args as readonly [Address, bigint, bigint, bigint, bigint, { permit2: { permitted: unknown[]; nonce: bigint }; signature: Hex }]
    expect([adapter, marketId, reserveId, amount, fee]).toEqual([ADAPTER, 7n, 1n, 2_000_000_000n, 2_000_000n])
    expect(pull.permit2.permitted).toEqual([
      { token: USDC, amount: 2_000_000_000n },
      { token: USDC, amount: 2_000_000n },
    ])
    expect(pull.permit2.nonce).toBe(9n)
    expect(pull.signature).toBe(SIG)
  })

  it("needs no signature when the router already has the allowance", async () => {
    const { deps, sent, signed } = harness({ routerAllowance: 2n ** 255n })
    await executeBorrowOnChain(deps, intent({ actionType: "repay", debtPositionId: "debt:31337:7:1", amountUsd6: 2_000_000_000n }))
    expect(signed).toEqual([])
    const pull = routerCall(sent).args[5] as { permit2: { permitted: unknown[] }; permits: unknown[] }
    expect(pull.permit2.permitted).toEqual([])
    expect(pull.permits).toEqual([])
  })

  it("pledges with the NFT permit for the LPVault and the LP-value fee in USDC, in one transaction", async () => {
    const { deps, sent, signed, onConfirmed } = harness({ permit2Allowance: 2n ** 255n, lps: [lp(11n, 30_000_000_000n), lp(12n, 60_000_000_000n, KEY_B)] })
    const r = await executeBorrowOnChain(deps, intent({ actionType: "deposit", marketId: "weth-usdc-30", amountUsd6: 40_000_000_000n }))
    expect(r.result.status).toBe("success")
    expect(sent).toHaveLength(1)
    expect(signed.map((s) => s.primaryType)).toEqual(["Permit", "PermitBatchTransferFrom"])
    expect(signed[0]!.message).toMatchObject({ spender: VAULT, tokenId: 12n, nonce: 4n })
    const call = routerCall(sent)
    expect(call.functionName).toBe("pledge")
    const [adapter, key, nft, feeReserveId, fee] = call.args as readonly [Address, Hex, { manager: Address }, bigint, bigint]
    // 10 bps of the $50,000 credit, in USDC.
    expect([adapter, key, nft.manager, feeReserveId, fee]).toEqual([ADAPTER, KEY_B, NPM, 1n, 50_000_000n])
    expect(onConfirmed).toHaveBeenCalledWith(expect.objectContaining({ poolSlug: "weth-usdc-30" }), WALLET)
  })

  it("pledges a wallet LP and borrows on it in one action: the pledge first, then the borrow", async () => {
    const { deps, sent, onConfirmed } = harness({ permit2Allowance: 2n ** 255n, lps: [lp(12n, 60_000_000_000n, KEY_B)] })
    const r = await executeBorrowOnChain(
      deps,
      intent({ marketId: "weth-usdc-30", assetId: "usdc", amountUsd6: 1_200_000_000n, pledgePositionKey: KEY_B }),
    )
    expect(r.result.status).toBe("success")
    const calls = sent
      .filter((c) => c.to === BORROW_ROUTER)
      .map((c) => decodeFunctionData({ abi: avanaBorrowRouterAbi, data: c.data }).functionName)
    expect(calls).toEqual(["pledge", "borrow"])
    // The pledge may have opened the account: its market is named, so the next read finds it.
    expect(onConfirmed).toHaveBeenCalledTimes(1)
    expect(onConfirmed).toHaveBeenCalledWith(expect.objectContaining({ poolSlug: "weth-usdc-30" }), WALLET)
  })

  it("reads the positions again when the pledge landed and the borrow after it was turned down", async () => {
    const { deps, onConfirmed } = harness({ permit2Allowance: 2n ** 255n, lps: [lp(12n, 60_000_000_000n, KEY_B)] })
    const wallet = await deps.wallet()
    let sends = 0
    const refusing = {
      ...wallet,
      sendTransaction: async (call: Parameters<typeof wallet.sendTransaction>[0]) => {
        sends += 1
        if (sends > 1) throw Object.assign(new Error("User rejected the request."), { code: 4001 })
        return wallet.sendTransaction(call)
      },
    }
    const r = await executeBorrowOnChain(
      { ...deps, wallet: async () => refusing },
      intent({ marketId: "weth-usdc-30", assetId: "usdc", amountUsd6: 1_200_000_000n, pledgePositionKey: KEY_B }),
    )
    expect(r.result.status).toBe("failed")
    expect(onConfirmed).toHaveBeenCalledWith(expect.objectContaining({ poolSlug: "weth-usdc-30" }), WALLET)
  })

  it("plans every prompt of a borrow that pledges first, the pledge's own included, one row per prompt", async () => {
    const { previewBorrowOnChain } = await import("@/app/lib/borrow-system/chain-preview")
    const borrowWithPledge = intent({ marketId: "weth-usdc-30", assetId: "usdc", amountUsd6: 1_200_000_000n, pledgePositionKey: KEY_B })
    const { deps, sent, signed } = harness({ permit2Allowance: 2n ** 255n, lps: [lp(12n, 60_000_000_000n, KEY_B)] })
    const preview = await previewBorrowOnChain({ ...deps, callMode: async () => null }, borrowWithPledge)
    const steps = preview.walletSteps!
    expect(steps.filter((step) => step.kind === "transaction").map((step) => step.purpose ?? null)).toEqual(["pledge", null])
    await executeBorrowOnChain(deps, borrowWithPledge)
    expect(steps).toHaveLength(signed.length + sent.length)
  })

  it("pays a pledge's fee in GHO when the wallet has no USDC, and names the fee when it has neither", async () => {
    const GHO = getAddress("0x00000000000000000000000000000000000000e9")
    const both = {
      ...refs,
      debtReserves: [...refs.debtReserves, { ...refs.debtReserves[0]!, reserveId: "0", asset: GHO, assetSlug: "stable-gho", decimals: 18 }],
    }
    const pledge = intent({ actionType: "deposit", marketId: "weth-usdc-30", amountUsd6: 40_000_000_000n })
    const run = async (gho: bigint) => {
      const { deps, sent } = harness({ routerAllowance: 2n ** 255n, lps: [lp(12n, 60_000_000_000n, KEY_B)] })
      const chain = deps.chain()
      const readContract = (async (call: { functionName: string; address: Address }) =>
        call.functionName === "balanceOf" ? (call.address === GHO ? gho : 0n) : chain.readContract(call as never)) as never
      const r = await executeBorrowOnChain({ ...deps, refs: () => both, chain: () => ({ ...chain, readContract }) }, pledge)
      return { r, sent }
    }
    const paid = await run(100n * 10n ** 18n)
    expect(paid.r.result.status).toBe("success")
    expect(routerCall(paid.sent).args.slice(3, 5)).toEqual([0n, 50n * 10n ** 18n])
    const short = await run(0n)
    expect(short.sent).toEqual([])
    expect(short.r.result.error).toBe("You need 50 USDC in your wallet for the fee.")
  })

  it("withdraws part of a position with the LP-value fee on the value removed", async () => {
    const { deps, sent } = harness({ routerAllowance: 2n ** 255n })
    const r = await executeBorrowOnChain(
      deps,
      intent({
        actionType: "withdraw",
        positionId: "collateral:31337:7",
        payload: { type: "removeCollateral", walletId: WALLET, positionId: "collateral:31337:7", percentBps: 5_000 },
      }),
    )
    expect(r.result.status).toBe("success")
    const call = routerCall(sent)
    expect(call.functionName).toBe("withdrawCollateral")
    const [, key, liquidity, mins, feeReserveId, fee] = call.args as readonly [Address, Hex, bigint, readonly bigint[], bigint, bigint]
    expect([key, liquidity, mins, feeReserveId]).toEqual([KEY_B, 500n, [99n * 10n ** 16n, 1_980_000_000n], 1n])
    // Half of $100,000 removed: 10 bps is 50 USDC.
    expect(fee).toBe(50_000_000n)
  })

  it("collects LP fees with the fee taken from each claimed token, in that token", async () => {
    const { deps, sent, signed } = harness()
    const r = await executeBorrowOnChain(
      deps,
      intent({ actionType: "claim", payload: { type: "claim", walletId: WALLET, rewardPositionIds: ["reward-1"] } as never }),
    )
    expect(r.result.status).toBe("success")
    expect(signed).toEqual([])
    const call = routerCall(sent)
    expect(call.functionName).toBe("collectFees")
    expect(call.args).toEqual([ADAPTER, 7n, [KEY_B], [5n * 10n ** 13n, 120_000n]])
  })

  it("sends nothing when the simulation of the router call fails", async () => {
    const { deps, sent } = harness({ simulationFails: true })
    const r = await executeBorrowOnChain(deps, intent({ marketId: "weth-usdc-30", assetId: "usdc", amountUsd6: 1_000_000n }))
    expect(r.result).toMatchObject({ status: "failed", error: REVERT_UNKNOWN })
    expect(sent).toEqual([])
  })

  it("reports a reverted transaction and does not refresh", async () => {
    const { deps, onConfirmed } = harness({ reverted: true })
    const r = await executeBorrowOnChain(deps, intent({ marketId: "weth-usdc-30", assetId: "usdc", amountUsd6: 1_000_000n }))
    expect(r.result).toMatchObject({ status: "failed", error: "The transaction reverted.", hash: HASH })
    expect(onConfirmed).not.toHaveBeenCalled()
  })
})

const TRANSFER = parseAbi(["event Transfer(address indexed from, address indexed to, uint256 value)"])
const transfer = (token: Address, from: Address, to: Address, value: bigint) =>
  ({ address: token, topics: encodeEventTopics({ abi: TRANSFER, eventName: "Transfer", args: { from, to } }), data: encodeAbiParameters([{ type: "uint256" }], [value]) }) as unknown as Log

describe("a borrow receipt's amount", () => {
  it("reads the debt token the transaction moved: a borrow's payout plus its fee, a repay's pull less its fee", async () => {
    const borrowed = harness()
    borrowed.deps.chain().waitForReceipt = async () => ({ status: "success", logs: [transfer(USDC, BORROW_ROUTER, WALLET, 1_198_800_000n)] })
    const b = await executeBorrowOnChain(borrowed.deps, intent({ marketId: "weth-usdc-30", assetId: "usdc", amountUsd6: 1_200_000_000n }))
    expect(b.receipt.executedAmount).toBe(1_200)
    expect(b.historyItem.executedAmountUsd6).toBe(1_200_000_000n)

    const repaid = harness({ routerAllowance: 2n ** 255n })
    // A repay that took less than reviewed: 1,500 USDC and its 2 USDC fee.
    repaid.deps.chain().waitForReceipt = async () => ({ status: "success", logs: [transfer(USDC, WALLET, BORROW_ROUTER, 1_502_000_000n)] })
    const r = await executeBorrowOnChain(repaid.deps, intent({ actionType: "repay", debtPositionId: "debt:31337:7:1", amountUsd6: 2_000_000_000n }))
    expect(r.receipt.executedAmount).toBe(1_500)
    expect(r.historyItem.executedAmountUsd6).toBe(1_500_000_000n)
  })

  it("keeps the reviewed amount when the logs show no transfer", async () => {
    const { deps } = harness()
    const b = await executeBorrowOnChain(deps, intent({ marketId: "weth-usdc-30", assetId: "usdc", amountUsd6: 1_200_000_000n }))
    expect(b.receipt.executedAmount).toBeUndefined()
    expect(b.historyItem.executedAmountUsd6).toBe(1_200_000_000n)
  })
})

describe("pickCovering", () => {
  const v = (x: bigint) => x
  it("takes the smallest single item that covers the target", () => {
    expect(pickCovering([5n, 50n, 30n], v, 25n)).toEqual([30n])
  })
  it("takes the largest first until the target is covered", () => {
    expect(pickCovering([5n, 10n, 20n], v, 28n)).toEqual([20n, 10n])
  })
})

describe("executeBorrowOnChain from a wallet that sends atomic batches", () => {
  /** The harness's wallet with an atomic call queue: each `wallet_sendCalls` is kept, nothing is signed. */
  function batching(deps: ReturnType<typeof harness>["deps"]) {
    const batches: { to: Address; data: Hex }[][] = []
    const wallet = async () => {
      const single = await deps.wallet()
      return {
        ...single,
        batch: {
          mode: "atomic" as const,
          queued: [],
          after: [],
          sendCalls: async (calls: readonly { to: Address; data: Hex }[]) => (batches.push([...calls]), "batch-1"),
          waitForCalls: async () => ({ status: "success" as const, hashes: [HASH as Hex] }),
        },
      } satisfies BorrowWallet
    }
    return { deps: { ...deps, wallet }, batches }
  }
  const names = (calls: { to: Address; data: Hex }[]) =>
    calls.filter((c) => c.to === BORROW_ROUTER).map((c) => decodeFunctionData({ abi: avanaBorrowRouterAbi, data: c.data }).functionName)

  it("pledges a v3 position in two windows: its NFT approval alone, then the fee's exact approval and the pledge", async () => {
    const h = harness({ lps: [lp(12n, 60_000_000_000n, KEY_B)] })
    const { deps, batches } = batching(h.deps)
    const r = await executeBorrowOnChain(deps, intent({ actionType: "deposit", marketId: "weth-usdc-30", amountUsd6: 40_000_000_000n }))
    expect(r.result.status).toBe("success")
    expect(h.signed).toEqual([])
    expect(h.sent.map((c) => c.to)).toEqual([NPM])
    expect(batches).toHaveLength(1)
    expect(batches[0]!.map((c) => c.to)).toEqual([USDC, BORROW_ROUTER])
    expect(names(batches[0]!)).toEqual(["pledge"])
  })

  it("pledges a wallet v3 LP and borrows on it: the NFT approval alone, then one window", async () => {
    const h = harness({ lps: [lp(12n, 60_000_000_000n, KEY_B)] })
    const { deps, batches } = batching(h.deps)
    const r = await executeBorrowOnChain(deps, intent({ marketId: "weth-usdc-30", assetId: "usdc", amountUsd6: 1_200_000_000n, pledgePositionKey: KEY_B }))
    expect(r.result.status).toBe("success")
    expect(h.signed).toEqual([])
    expect(h.sent.map((c) => c.to)).toEqual([NPM])
    expect(batches).toHaveLength(1)
    expect(batches[0]!.map((c) => c.to)).toEqual([USDC, BORROW_ROUTER, BORROW_ROUTER])
    expect(names(batches[0]!)).toEqual(["pledge", "borrow"])
  })

  it("repays and removes collateral in one window each: an exact approval and the router call", async () => {
    for (const action of [
      intent({ actionType: "repay", debtPositionId: "debt:31337:7:1", amountUsd6: 2_000_000_000n }),
      intent({
        actionType: "withdraw",
        positionId: "collateral:31337:7",
        payload: { type: "removeCollateral", walletId: WALLET, positionId: "collateral:31337:7", percentBps: 5_000 },
      }),
    ]) {
      const h = harness()
      const { deps, batches } = batching(h.deps)
      const r = await executeBorrowOnChain(deps, action)
      expect(r.result.status).toBe("success")
      expect(h.signed).toEqual([])
      expect(h.sent).toEqual([])
      expect(batches).toHaveLength(1)
      expect(batches[0]!.map((c) => c.to)).toEqual([USDC, BORROW_ROUTER])
    }
  })

  it("borrows as one plain transaction: nothing to set up, no batch", async () => {
    const h = harness()
    const { deps, batches } = batching(h.deps)
    await executeBorrowOnChain(deps, intent({ marketId: "weth-usdc-30", assetId: "usdc", amountUsd6: 1_000_000_000n }))
    expect(batches).toEqual([])
    expect(h.sent).toHaveLength(1)
    expect(h.signed).toEqual([])
  })
})
