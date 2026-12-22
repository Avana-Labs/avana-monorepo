import { describe, expect, it, vi } from "vitest"
import { avanaBorrowRouterAbi } from "@avana/protocol/abis"
import { decodeFunctionData, encodeFunctionResult, maxUint256, type Address, type Hex } from "viem"
import { LOOP_LEVERAGE_TOO_HIGH, LOOP_NO_ROUTE, LOOP_PRICE_IMPACT_TOO_HIGH, loopPositionId, previewLoopOnChain, readLoopLive, type LoopChain, type LoopExecutionDeps } from "@/app/lib/loop-system/chain"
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
const GHO = "0x00000000000000000000000000000000000000c3"
const ROUTER = "0x00000000000000000000000000000000000000b1"
const QUOTER = "0x00000000000000000000000000000000000000b2"
const POOL = `0x${"11".repeat(32)}` as Hex
const KEY = `0x${"0".repeat(62)}2a` as Hex

const refs: ChainBorrowRefs = {
  wallet: WALLET,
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

type Leg = { amountIn: bigint; minOut: bigint; sqrtPriceLimitX96: bigint; path: readonly { intermediateCurrency: string; hooks: string }[] }
type LoopArgs = readonly [
  Address,
  { positionKey: Hex; hook: string; marketId: bigint; reserveId: bigint },
  readonly { minLiquidityAdded: bigint; borrowAmount: bigint; minSwapOut: bigint; swapAmount: bigint; legs: readonly Leg[] }[],
  { maxFinalDebt: bigint; minHealthFactor: bigint; minTotalLiquidityAdded: bigint; deadline: number },
  bigint,
]

const ghoMarket: LoopMarket = {
  ...market,
  id: "usdc-usdt-gho-loop",
  debt: { address: GHO, symbol: "GHO", decimals: 18, priceUsd: 1, reserveId: "3", borrowApy: 0.04 },
  debtRouted: true,
}
const ghoRefs: ChainBorrowRefs = {
  ...refs,
  debtReserves: [
    ...refs.debtReserves,
    { chainId: 1, spoke: SPOKE, reserveId: "3", asset: GHO, assetSlug: "gho", decimals: 18, priceUsd8: "100000000" },
  ],
  tokenPrices: [...refs.tokenPrices!, { chainId: 1, token: USDC, priceUsd8: "100000000" }],
}

function fakeChain(options: { rejectTight?: boolean; rejectHealth?: boolean; rejectSlippage?: boolean; gho?: boolean; noRoute?: boolean; walletDebtToken?: bigint; refs?: ChainBorrowRefs } = {}) {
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
    ...(options.walletDebtToken === undefined ? {} : { balanceOf: options.walletDebtToken }),
    poolKey: { currency0: USDC, currency1: USDT, fee: 8_388_608, tickSpacing: 1, hooks: HOOK },
  }
  const quotes: { path: readonly { intermediateCurrency: string; fee: number; hooks: string }[] }[] = []
  const calls: LoopArgs[] = []
  const chain: LoopChain = {
    readContract: vi.fn(async ({ functionName, args }) => {
      if (functionName === "quoteExactInput") {
        // Direct hookless GHO pools at fee 100 exist; GHO is worth 1 USD, as are USDC and USDT (6 decimals).
        const params = (args as readonly [{ exactCurrency: string; path: readonly { intermediateCurrency: string; fee: number; hooks: string }[]; exactAmount: bigint }])[0]
        quotes.push(params)
        if (options.noRoute || params.path.length !== 1 || params.path[0]!.fee !== 100) throw new Error("no pool")
        const ghoIn = params.exactCurrency.toLowerCase() === GHO
        const out = ghoIn ? params.exactAmount / 10n ** 12n : params.exactAmount * 10n ** 12n
        return [(out * 9_990n) / 10_000n, 0n]
      }
      if (!(functionName in reads)) throw new Error(`unexpected read ${functionName}`)
      return reads[functionName]
    }),
    latestBlockTimestamp: async () => 1_000n,
    call: vi.fn(async ({ to, data }) => {
      expect(to).toBe(ROUTER)
      const decoded = decodeFunctionData({ abi: avanaBorrowRouterAbi, data })
      const args = decoded.args as unknown as LoopArgs
      calls.push(args)
      if (options.rejectTight && calls.length > 1) return { ok: false as const, error: Object.assign(new Error("reverted"), { data: `0xa771afc3${"0".repeat(192)}` }) }
      // `HealthFactorBelowThreshold()` as viem surfaces it: the revert data on a nested cause.
      if (options.rejectHealth) return { ok: false as const, error: new Error("reverted", { cause: Object.assign(new Error("execution reverted"), { data: "0x851aedc1" }) }) }
      // `V4TooLittleReceived(minOut, received)` from a route swap leg, as anvil returned it for a 2x GHO loop.
      if (options.rejectSlippage)
        return { ok: false as const, error: new Error("reverted", { cause: Object.assign(new Error("execution reverted"), { data: `0x8b063d73${"0".repeat(56)}f8a24354${"0".repeat(56)}f65cfc91` }) }) }
      const borrowed = args[2].reduce((sum, step) => sum + step.borrowAmount, 0n)
      const swappedIn = args[2].reduce((sum, step) => sum + step.swapAmount, 0n)
      const routedIn = [0, 1].map((i) => args[2].reduce((sum, step) => sum + (step.legs[i]?.amountIn ?? 0n), 0n))
      return {
        ok: true as const,
        data: encodeFunctionResult({
          abi: avanaBorrowRouterAbi,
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
            routedIn: [routedIn[0]!, routedIn[1]!],
            routedOut: [routedIn[0]! / 10n ** 12n, routedIn[1]! / 10n ** 12n],
            routedRefunded: [0n, 0n],
          },
        }),
      }
    }),
    waitForReceipt: async () => ({ status: "success", logs: [] }),
  }
  const deps: LoopExecutionDeps = {
    refs: () => options.refs ?? (options.gho ? ghoRefs : refs),
    chain: () => chain,
    wallet: async () => null,
    market: (slug) => (slug === market.id ? market : slug === ghoMarket.id ? ghoMarket : null),
    routers: () => ({ chainId: 1, borrowRouter: ROUTER, actionRouter: ROUTER, permit2: ROUTER, v4Quoter: QUOTER }),
  }
  return { deps, calls, quotes }
}

describe("previewLoopOnChain", () => {
  it("simulates loose, tightens to the simulation and reviews the exact tightened call", async () => {
    const { deps, calls } = fakeChain()
    const preview = await previewLoopOnChain(deps, intent)

    expect(preview.validationErrors).toEqual([])
    expect(preview.allowed).toBe(true)
    expect(calls).toHaveLength(2)
    const [loose, tight] = calls
    // Through the borrow router: the adapter, then the hook, market and reserve the LP reviewed; no fee in a simulation.
    expect(tight![0].toLowerCase()).toBe(ADAPTER)
    expect({ ...tight![1], hook: tight![1].hook.toLowerCase() }).toEqual({ positionKey: KEY, hook: HOOK, marketId: 7n, reserveId: 2n })
    expect(tight![4]).toBe(0n)
    // A debt in the pool (Smart Loop) has no routed legs.
    expect(tight![2].every((step) => step.legs.length === 0)).toBe(true)
    // Loose first: only the floor and the deadline bind.
    expect(loose![2].every((step) => step.minLiquidityAdded === 1n)).toBe(true)
    expect(loose![3].maxFinalDebt).toBe(maxUint256)
    // Then the simulated result less slippage, with an interest buffer on the debt.
    expect(tight![2].map((step) => step.borrowAmount)).toEqual(loose![2].map((step) => step.borrowAmount))
    expect(tight![2].every((step) => step.minLiquidityAdded > 1n)).toBe(true)
    expect(tight![3].minTotalLiquidityAdded).toBe((1_000_000_000_000n * 9_950n) / 10_000n)
    const borrowed = loose![2].reduce((sum, step) => sum + step.borrowAmount, 0n)
    expect(tight![3].maxFinalDebt).toBeGreaterThan(borrowed)
    expect(tight![3].minHealthFactor).toBe((1_800_000_000_000_000_000n * 9_950n) / 10_000n)
    expect(tight![3].deadline).toBe(1_600)

    expect(preview.reviewed).toMatchObject({
      chainId: 1,
      router: ROUTER,
      call: { functionName: "loop" },
      deadline: 1_600,
      executor: "0x00000000000000000000000000000000000000e0",
    })
    // The front-end fee (Q-409) on the total borrowed, in the debt token: a real fee leg and fee row.
    const borrowedUnits = loose![2].reduce((sum, step) => sum + step.borrowAmount, 0n)
    expect(preview.reviewed!.fee).toMatchObject({ action: "loop", token: USDC })
    expect(preview.reviewed!.fee!.amount).toBe(
      frontendFeeAmount("loop", borrowedUnits, 6, frontendFeeRules(), 100_000_000n),
    )
    expect(preview.reviewed!.fee!.amount).toBeGreaterThan(0n)
    expect(preview.platformFee.usd).toBeGreaterThan(0)
    expect(preview.reviewed!.call.args[3]).toEqual(tight![3])
    expect(preview.after.healthFactor).toBe(1.8)
    expect(preview.stepCount).toBe(loose![2].length)
    expect(preview.executionCostUsd).toBeGreaterThan(0)
  })

  it("quotes a GHO loop with two routed legs per step that spend the loan, priced by the V4Quoter", async () => {
    const { deps, calls, quotes } = fakeChain({ gho: true })
    const preview = await previewLoopOnChain(deps, { ...intent, marketSlug: ghoMarket.id })
    expect(preview.validationErrors).toEqual([])
    expect(preview.allowed).toBe(true)
    // Routes were searched over hookless pools and the Loop pool, direct and through a connector.
    expect(quotes.some((q) => q.path.length === 2)).toBe(true)
    expect(quotes.some((q) => q.path.some((hop) => hop.hooks.toLowerCase() === HOOK))).toBe(true)
    const [loose, tight] = calls
    expect(tight![1].reserveId).toBe(3n)
    for (const step of tight![2]) {
      expect(step.swapAmount).toBe(0n)
      expect(step.legs).toHaveLength(2)
      expect(step.legs[0]!.amountIn + step.legs[1]!.amountIn).toBe(step.borrowAmount)
      expect(step.legs[0]!.path.at(-1)!.intermediateCurrency.toLowerCase()).toBe(USDC)
      expect(step.legs[1]!.path.at(-1)!.intermediateCurrency.toLowerCase()).toBe(USDT)
      expect(step.legs.every((leg) => leg.sqrtPriceLimitX96 > 0n)).toBe(true)
    }
    // Loose legs accept any output; tight legs carry the simulated output less slippage.
    expect(loose![2].every((step) => step.legs.every((leg) => leg.minOut === 1n))).toBe(true)
    expect(tight![2].every((step) => step.legs.every((leg) => leg.minOut > 1n))).toBe(true)
    // The fee is in GHO, on the total borrowed.
    expect(preview.reviewed!.fee).toMatchObject({ action: "loop", token: GHO })
  })

  it("blocks a GHO loop when no route reaches the pool tokens", async () => {
    const { deps, calls } = fakeChain({ gho: true, noRoute: true })
    const preview = await previewLoopOnChain(deps, { ...intent, marketSlug: ghoMarket.id })
    expect(preview.allowed).toBe(false)
    expect(preview.validationErrors).toEqual([LOOP_NO_ROUTE])
    expect(calls).toEqual([])
  })

  it("blocks the review when the tightened call no longer simulates", async () => {
    const { deps } = fakeChain({ rejectTight: true })
    const preview = await previewLoopOnChain(deps, intent)
    expect(preview.allowed).toBe(false)
    expect(preview.reviewed).toBeNull()
    // The adapter's own limits check: a loop has a target to lower, not an amount.
    expect(preview.validationErrors).toEqual([LOOP_LEVERAGE_TOO_HIGH])
  })

  it("names an unreachable leverage when the chain reports the health factor below the minimum", async () => {
    const { deps } = fakeChain({ rejectHealth: true })
    const preview = await previewLoopOnChain(deps, intent)
    expect(preview.allowed).toBe(false)
    expect(preview.validationErrors).toEqual([LOOP_LEVERAGE_TOO_HIGH])
  })

  it("names the price impact when a route swap leg returns less than its minimum", async () => {
    const { deps } = fakeChain({ rejectSlippage: true })
    const preview = await previewLoopOnChain(deps, intent)
    expect(preview.allowed).toBe(false)
    expect(preview.validationErrors).toEqual([LOOP_PRICE_IMPACT_TOO_HIGH])
  })

  it("names the fee a wallet cannot pay, before Review (the simulation runs without it)", async () => {
    const { deps } = fakeChain({ gho: true, walletDebtToken: 0n })
    const preview = await previewLoopOnChain(deps, { ...intent, marketSlug: ghoMarket.id })
    expect(preview.allowed).toBe(false)
    expect(preview.reviewed).toBeNull()
    expect(preview.validationErrors[0]).toMatch(/^You need [\d.,]+ GHO in your wallet for the fee\.$/)
  })

  it("loops an LP still in the wallet on its own integration's Spoke, not a same-numbered market's (S7-112)", async () => {
    // v3 and v4 both have a market 7. The v3 one was found first, so its Spoke's USDC reserve was sent as the v4 pledge's
    // fee reserve and the chain answered NotDebtReserve.
    const v3Spoke = "0x00000000000000000000000000000000000000e3"
    const row = { chainId: 1, marketId: "7", poolSlug: "v4-usdc-usdt" }
    const mixed: ChainBorrowRefs = {
      ...ghoRefs,
      accounts: [],
      markets: [
        { ...row, integrationId: 1, spoke: v3Spoke, poolSlug: "v3-usdc-usdt" },
        { ...row, integrationId: 4, spoke: SPOKE },
      ] as never,
      debtReserves: [
        { chainId: 1, spoke: v3Spoke, reserveId: "1", asset: USDC, assetSlug: "v3-usdc", decimals: 6, priceUsd8: "100000000" },
        { chainId: 1, spoke: v3Spoke, reserveId: "3", asset: GHO, assetSlug: "v3-gho", decimals: 18, priceUsd8: "100000000" },
        { chainId: 1, spoke: SPOKE, reserveId: "3", asset: GHO, assetSlug: "gho", decimals: 18, priceUsd8: "100000000" },
      ],
    }
    const { deps } = fakeChain({ refs: mixed })
    const chain = deps.chain(1)!
    chain.simulateCalls = vi.fn(async ({ account, calls }) => chain.call({ account, ...calls.at(-1)! }))
    deps.lps = () => [
      { chainId: 1, integrationId: 4, marketId: "7", positionKey: KEY, npm: MANAGER, tokenId: 42n, valueUsd6: 9_976_000_000n } as never,
    ]
    const preview = await previewLoopOnChain(deps, { ...intent, marketSlug: ghoMarket.id })
    expect(preview.validationErrors).toEqual([])
    expect(preview.reviewed!.pledge!.call).toMatchObject({ feeReserveId: 3n, feeToken: GHO })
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

describe("a loop position's live reads", () => {
  type Call = { address: string; functionName: string; args?: readonly unknown[] }
  const reader = (fees: () => unknown) => {
    const calls: Call[] = []
    const chain = {
      readContract: async (call: Call) => {
        calls.push(call)
        if (call.functionName === "feesOf") return fees()
        if (call.functionName === "getUserTotalDebt") return 7_000_000n
        throw new Error(`unexpected read ${call.functionName}`)
      },
    }
    return { calls, deps: { refs: () => refs, chain: () => chain as never } }
  }

  it("reads the NFT's claimable fees from the LP vault and the debt from the Spoke", async () => {
    const { calls, deps } = reader(() => [1_500_000n, 2_000_000n])
    expect(await readLoopLive(deps, WALLET, market, { positionKey: KEY, marketId: "7" })).toEqual({
      lpVault: VAULT,
      live: { uncollected: ["1500000", "2000000"], debts: [{ reserveId: "2", debt: "7000000" }] },
    })
    expect(calls.find((c) => c.functionName === "feesOf")).toMatchObject({ address: VAULT, args: [KEY] })
  })

  it("leaves the fees out when the vault cannot read them", async () => {
    const { deps } = reader(() => {
      throw new Error("execution reverted")
    })
    expect(await readLoopLive(deps, WALLET, market, { positionKey: KEY, marketId: "7" })).toEqual({
      lpVault: VAULT,
      live: { debts: [{ reserveId: "2", debt: "7000000" }] },
    })
  })
})
