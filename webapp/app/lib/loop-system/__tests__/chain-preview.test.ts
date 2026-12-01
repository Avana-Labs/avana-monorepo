import { describe, expect, it, vi } from "vitest"
import { decodeFunctionData, encodeFunctionResult, maxUint256, type Hex } from "viem"
import { LOOP_ADAPTER_ABI } from "@/app/lib/loop-system/abi"
import { loopPositionId, previewLoopOnChain, type LoopChain, type LoopExecutionDeps } from "@/app/lib/loop-system/chain"
import type { ChainBorrowRefs } from "@/app/lib/borrow-system/chain-refs"
import type { LoopIntent } from "@/app/lib/loop-system/contracts"
import type { LoopMarket } from "@/app/lib/loop-system/types"
import { frontendFeeAmount, frontendFeeRules, isFeeAction } from "@/app/lib/fees/front-end-fee"

const WALLET = "0x00000000000000000000000000000000000000aa"
const ADAPTER = "0x00000000000000000000000000000000000000ad"
const VAULT = "0x00000000000000000000000000000000000000f1"
const SPOKE = "0x00000000000000000000000000000000000000f2"
const PROXY = "0x00000000000000000000000000000000000000f3"
const HOOK = "0x00000000000000000000000000000000000000f4"
const MANAGER = "0x00000000000000000000000000000000000000f5"
const USDC = "0x00000000000000000000000000000000000000c1"
const USDT = "0x00000000000000000000000000000000000000c2"
const POOL = `0x${"11".repeat(32)}` as Hex
const KEY = `0x${"0".repeat(62)}2a` as Hex

const refs: ChainBorrowRefs = {
  wallet: WALLET,
  lenses: [],
  adapters: [{ chainId: 1, integrationId: 4, aaveAdapter: ADAPTER, lpVault: VAULT, riskModule: VAULT }],
  accounts: [{ chainId: 1, integrationId: 4, marketId: "7", spoke: SPOKE, proxy: PROXY, poolSlug: "v4-usdc-usdt" }],
  debtReserves: [
    { chainId: 1, spoke: SPOKE, reserveId: "2", asset: USDC, assetSlug: "usdc", decimals: 6, priceUsd8: "100000000" },
  ],
  tokenPrices: [{ chainId: 1, token: USDT, priceUsd8: "100000000" }],
}

const market: LoopMarket = {
  id: "usdc-usdt-loop",
  chainId: 1,
  marketId: "7",
  integrationId: 4,
  poolSlug: "v4-usdc-usdt",
  poolId: POOL,
  hook: HOOK,
  pairLabel: "USDC / USDT",
  token0: { address: USDC, symbol: "USDC", decimals: 6, priceUsd: 1 },
  token1: { address: USDT, symbol: "USDT", decimals: 6, priceUsd: 1 },
  debt: { address: USDC, symbol: "USDC", decimals: 6, priceUsd: 1, reserveId: "2", borrowApy: 0.05 },
  feeMode: "stable",
  bands: [
    {
      slug: "v4-usdc-usdt",
      marketId: "7",
      integrationId: 4,
      range: { kind: "custom", lowerPct: 1, upperPct: 1 },
      tickLower: -100,
      tickUpper: 100,
      collateralFactor: 0.9,
      liquidationThreshold: 0.9,
      maxLeverage: 7,
      swapFeeApr: 0.08,
      tvlUsd: 1_000_000,
    },
  ],
  tickLower: -100,
  tickUpper: 100,
  collateralFactor: 0.9,
  liquidationThreshold: 0.9,
  minHealthFactor: 1.05,
  maxLeverage: 7,
  swapFeeApr: 0.08,
  netApyAtMax: 0.26,
  tvlUsd: 1_000_000,
  availableLiquidityUsd: 1_000_000_000,
  donations24hUsd: 0,
  status: "active",
}

const intent: LoopIntent = {
  id: "loop-1",
  actionType: "loop",
  walletId: WALLET,
  marketSlug: market.id,
  positionId: loopPositionId(1, "7", KEY),
  targetLeverage: 2,
  requestedAt: 0,
}

type LoopArgs = readonly [
  Hex,
  string,
  bigint,
  bigint,
  readonly { minLiquidityAdded: bigint; borrowAmount: bigint; minSwapOut: bigint; swapAmount: bigint }[],
  { maxFinalDebt: bigint; minHealthFactor: bigint; minTotalLiquidityAdded: bigint; deadline: number },
]

function fakeChain(options: { rejectTight?: boolean } = {}) {
  const reads: Record<string, unknown> = {
    getUserAccountData: {
      totalCollateralValue: 9_976_000_000n * 10n ** 20n,
      totalDebtValueRay: 0n,
      healthFactor: maxUint256,
      avgCollateralFactor: 0n,
    },
    getUserTotalDebt: 0n,
    positionsOf: [KEY],
    getPosition: { account: PROXY, marketId: 7n, liquidity: 1_000_000_000_000n, credit: 1n },
    positionInfo: [POOL, -100, 100, 1_000_000_000_000n],
    POOL_MANAGER: MANAGER,
    extsload: `0x${(2n ** 96n).toString(16).padStart(64, "0")}`,
    quoteFee: 100,
    EXECUTOR: "0x00000000000000000000000000000000000000e0",
  }
  const calls: LoopArgs[] = []
  const chain: LoopChain = {
    readContract: vi.fn(async ({ functionName }) => {
      if (!(functionName in reads)) throw new Error(`unexpected read ${functionName}`)
      return reads[functionName]
    }),
    latestBlockTimestamp: async () => 1_000n,
    call: vi.fn(async ({ data }) => {
      const decoded = decodeFunctionData({ abi: LOOP_ADAPTER_ABI, data })
      const args = decoded.args as unknown as LoopArgs
      calls.push(args)
      if (options.rejectTight && calls.length > 1) return { ok: false as const, error: new Error("FinalLimits") }
      const borrowed = args[4].reduce((sum, step) => sum + step.borrowAmount, 0n)
      const swappedIn = args[4].reduce((sum, step) => sum + step.swapAmount, 0n)
      return {
        ok: true as const,
        data: encodeFunctionResult({
          abi: LOOP_ADAPTER_ABI,
          functionName: "loop",
          result: {
            borrowed,
            swappedIn,
            swappedOut: (swappedIn * 9_999n) / 10_000n,
            repaid: 0n,
            refundedDebt: 0n,
            refundedOther: 0n,
            liquidityAdded: 1_000_000_000_000n,
            finalDebt: borrowed,
            healthFactor: 1_800_000_000_000_000_000n,
          },
        }),
      }
    }),
    waitForReceipt: async () => ({ status: "success", logs: [] }),
  }
  const deps: LoopExecutionDeps = {
    refs: () => refs,
    chain: () => chain,
    wallet: async () => null,
    market: (slug) => (slug === market.id ? market : null),
  }
  return { deps, calls }
}

describe("previewLoopOnChain", () => {
  it("simulates loose, tightens to the simulation and reviews the exact tightened call", async () => {
    const { deps, calls } = fakeChain()
    const preview = await previewLoopOnChain(deps, intent)

    expect(preview.validationErrors).toEqual([])
    expect(preview.allowed).toBe(true)
    expect(calls).toHaveLength(2)
    const [loose, tight] = calls
    // The hook, market and reserve the LP reviewed.
    expect(tight![0]).toBe(KEY)
    expect(tight![1].toLowerCase()).toBe(HOOK)
    expect(tight![2]).toBe(7n)
    expect(tight![3]).toBe(2n)
    // Loose first: only the floor and the deadline bind.
    expect(loose![4].every((step) => step.minLiquidityAdded === 1n)).toBe(true)
    expect(loose![5].maxFinalDebt).toBe(maxUint256)
    // Then the simulated result less slippage, with an interest buffer on the debt.
    expect(tight![4].map((step) => step.borrowAmount)).toEqual(loose![4].map((step) => step.borrowAmount))
    expect(tight![4].every((step) => step.minLiquidityAdded > 1n)).toBe(true)
    expect(tight![5].minTotalLiquidityAdded).toBe((1_000_000_000_000n * 9_950n) / 10_000n)
    const borrowed = loose![4].reduce((sum, step) => sum + step.borrowAmount, 0n)
    expect(tight![5].maxFinalDebt).toBeGreaterThan(borrowed)
    expect(tight![5].minHealthFactor).toBe((1_800_000_000_000_000_000n * 9_950n) / 10_000n)
    expect(tight![5].deadline).toBe(1_600)

    expect(preview.reviewed).toMatchObject({
      chainId: 1,
      to: ADAPTER,
      deadline: 1_600,
      executor: "0x00000000000000000000000000000000000000e0",
    })
    // The front-end fee (Q-409) on the total borrowed, in the debt token: a real fee leg and fee row.
    const borrowedUnits = loose![4].reduce((sum, step) => sum + step.borrowAmount, 0n)
    expect(preview.reviewed!.fee).toMatchObject({ action: "loop", token: USDC })
    expect(preview.reviewed!.fee!.amount).toBe(
      frontendFeeAmount("loop", borrowedUnits, 6, frontendFeeRules(), 100_000_000n),
    )
    expect(preview.reviewed!.fee!.amount).toBeGreaterThan(0n)
    expect(preview.platformFee.usd).toBeGreaterThan(0)
    const reviewedArgs = decodeFunctionData({ abi: LOOP_ADAPTER_ABI, data: preview.reviewed!.data })
      .args as unknown as LoopArgs
    expect(reviewedArgs[5]).toEqual(tight![5])
    expect(preview.after.healthFactor).toBe(1.8)
    expect(preview.stepCount).toBe(loose![4].length)
    expect(preview.executionCostUsd).toBeGreaterThan(0)
  })

  it("blocks the review when the tightened call no longer simulates", async () => {
    const { deps } = fakeChain({ rejectTight: true })
    const preview = await previewLoopOnChain(deps, intent)
    expect(preview.allowed).toBe(false)
    expect(preview.reviewed).toBeNull()
    expect(preview.validationErrors[0]).toMatch(/rejected this loop/)
  })

  it("refuses a position outside the market", async () => {
    const { deps } = fakeChain()
    const preview = await previewLoopOnChain(deps, { ...intent, positionId: loopPositionId(1, "8", KEY) })
    expect(preview.allowed).toBe(false)
    expect(preview.validationErrors[0]).toBe("Choose a pledged position in this market.")
  })

  it("prices Loop and Close as real fee actions", () => {
    expect(isFeeAction("loop")).toBe(true)
    expect(isFeeAction("close")).toBe(true)
    expect(isFeeAction("deleverage")).toBe(true)
    expect(frontendFeeAmount("close", 10_000_000_000n, 6, frontendFeeRules(), 100_000_000n)).toBeGreaterThan(0n)
  })
})
