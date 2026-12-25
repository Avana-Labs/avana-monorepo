/* eslint-disable @typescript-eslint/no-explicit-any */
import { useMemo } from "react"
import { act, renderHook, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it } from "vitest"
import seed from "@sandbox/app/lib/sandbox-data/engine-seed.json"
import { bootEngine } from "@sandbox/app/lib/sandbox-engine/runtime/boot"
import type { SandboxEngine } from "@sandbox/app/lib/sandbox-engine/runtime/engine"
import { useMultiplySession } from "@sandbox/app/lib/multiply-system/use-multiply-session"
import { buildConvexMultiplySessionSeed } from "@sandbox/app/lib/multiply-system/demo-session"
import type { MultiplySandboxActionResult } from "@sandbox/app/lib/multiply-system/contracts"
import { multiplyResultToRecordArgs } from "@sandbox/app/lib/sandbox-tx/persistence"
import {
  advanceRevisionOnSuccess,
  seedRevisionFromReceipt,
  withExpectedRevision,
} from "@sandbox/app/lib/avana-session/optimistic-revision"
import { SANDBOX_WALLET } from "@sandbox/app/lib/sandbox-runtime/client"
import { useLoopSession } from "@/app/lib/loop-system/use-loop-session"
import type { LoopActionType } from "@/app/lib/loop-system/contracts"
import { SANDBOX_LOOP_MESSAGES, sandboxCollateralPriceUsd, useSandboxLoopAdapter, type SandboxPriceRow } from "../loop-adapter"
import { sandboxLoopMarkets } from "../loop-markets"
import { frontendFeeUsd } from "@/app/lib/fees/front-end-fee"
import { loopNetApy } from "@/app/lib/loop-system/read-model"
import { SANDBOX_OPENING_PREFIX, sandboxAddingPosition, sandboxLoopMaxUsd } from "../loop-opening"

/**
 * The Sandbox Loop flow end to end: the app's Loop session on the Sandbox adapter, the Sandbox's
 * multiply session, and every action recorded by the in-tab engine as the Sandbox records it.
 */

const MULTIPLY_SEED = buildConvexMultiplySessionSeed(SANDBOX_WALLET)
// A Loop the starter wallet does not hold (it holds every second Loop by slug).
const MARKET = "eth-usdt"

let engine: SandboxEngine
let prices: SandboxPriceRow[]

beforeEach(async () => {
  engine = await bootEngine({ seed: seed as never, wallet: SANDBOX_WALLET })
  prices = (await engine.runQuery("prices:getPrices", {})) as SandboxPriceRow[]
})

function useStack() {
  const revisions = useRevisions()
  const multiply = useMultiplySession({
    walletId: SANDBOX_WALLET,
    sessionSeed: MULTIPLY_SEED,
    persistState: false,
    persistTransaction: revisions.persist,
  })
  const adapter = useSandboxLoopAdapter(multiply as never, prices)
  const loop = useLoopSession({ walletId: SANDBOX_WALLET, adapter })
  return { multiply, loop }
}

/** The Sandbox's Convex persistence of a multiply result, with its revision bookkeeping. */
function useRevisions() {
  return useMemo(() => revisionsPersistence(), [])
}

function revisionsPersistence() {
  const revisions = new Map<string, number>()
  return {
    persist: async (result: MultiplySandboxActionResult) => {
      const { args, key } = withExpectedRevision(multiplyResultToRecordArgs(result, SANDBOX_WALLET), "multiply", revisions)
      const persisted: any = await engine.runMutation("sandbox/transactions:recordTransaction", args)
      if (persisted.revision != null) seedRevisionFromReceipt(revisions, key, persisted.revision)
      else advanceRevisionOnSuccess(revisions, key, persisted.idempotent)
      return {
        id: String(persisted.receipt.id),
        hash: persisted.receipt.hash,
        status: persisted.receipt.status,
        actionType: result.receipt.actionType,
        simulated: true,
        timestamp: persisted.receipt.timestamp,
      } as any
    },
  }
}

// S7-110: the forms read "Open a loop" and "Swap for ETH" for a moment, for a wallet that holds both.
describe("before the Sandbox wallet is read", () => {
  const session = (state: object) => ({ state: { markets: {}, positions: {}, ...state } }) as never
  const market = { poolSlug: MARKET } as never

  it("knows no loops and no budget, then answers once the wallet fills", async () => {
    const view = renderHook(({ multiply }) => useSandboxLoopAdapter(multiply, prices), {
      initialProps: { multiply: session({ walletBalancesUsd: { [SANDBOX_WALLET]: {} } }) },
    })
    expect(view.result.current.openingBudgetUsd!(SANDBOX_WALLET, market)).toBeNull()
    await expect(view.result.current.readPositions(SANDBOX_WALLET, [])).rejects.toThrow("still loading")

    view.rerender({ multiply: session({ walletBalancesUsd: { [SANDBOX_WALLET]: { [MARKET]: 5_556 } } }) })
    expect(view.result.current.openingBudgetUsd!(SANDBOX_WALLET, market)).toBe(5_556)
    await expect(view.result.current.readPositions(SANDBOX_WALLET, [])).resolves.toEqual([])
  })
})

// The catalog's own prices are far off the engine's (WBTC 65,000 against 45,128): one loop valued at them read $20K too big.
describe("what a held loop is valued at", () => {
  const record = { collateralAsset: { symbol: "WBTC", priceUsd: 65_000 } }
  const session = { state: { markets: {}, positions: {}, walletBalancesUsd: { [SANDBOX_WALLET]: { [MARKET]: 5_556 } } } } as never

  it("is the engine's last price even when it is too old to act on; a new action still gets the catalog's", () => {
    const stale = [{ symbol: "WBTC", priceUsd: 45_128, status: "invalid" }]
    expect(sandboxCollateralPriceUsd(record, stale, { lastKnown: true })).toBe(45_128)
    expect(sandboxCollateralPriceUsd(record, stale)).toBe(65_000)
    expect(sandboxCollateralPriceUsd(record, [{ symbol: "WBTC", priceUsd: 0, status: "invalid" }], { lastKnown: true })).toBe(65_000)
    expect(sandboxCollateralPriceUsd(record, [{ symbol: "WBTC", priceUsd: 45_128 }])).toBe(45_128)
  })

  it("is not stated while the engine's prices are still on their way", async () => {
    const view = renderHook(({ rows }: { rows: SandboxPriceRow[] | undefined }) => useSandboxLoopAdapter(session, rows), {
      initialProps: { rows: undefined as SandboxPriceRow[] | undefined },
    })
    await expect(view.result.current.readPositions(SANDBOX_WALLET, [])).rejects.toThrow("still loading")
    view.rerender({ rows: [] })
    await expect(view.result.current.readPositions(SANDBOX_WALLET, [])).resolves.toEqual([])
  })
})

async function mountStack() {
  const rendered = renderHook(() => useStack())
  await waitFor(() => expect(rendered.result.current.multiply.isHydrated).toBe(true))
  act(() => rendered.result.current.loop.hydrateMarkets(sandboxLoopMarkets()))
  await waitFor(() => expect(rendered.result.current.loop.positionsLoaded).toBe(true))
  return rendered
}

type Stack = ReturnType<typeof useStack>

function marketOf(stack: Stack) {
  const market = stack.loop.markets.find((entry) => entry.poolSlug === MARKET)
  if (!market) throw new Error("missing market")
  return market
}

function positionIn(stack: Stack) {
  return stack.loop.positions.find((entry) => entry.marketSlug === MARKET) ?? null
}

async function quote(stack: Stack, actionType: LoopActionType, positionId: string, targetLeverage?: number) {
  const intent = stack.loop.createIntent({
    actionType,
    marketSlug: marketOf(stack).id,
    positionId,
    ...(targetLeverage != null ? { targetLeverage } : {}),
  })
  return stack.loop.previewTransaction(intent)
}

async function run(rendered: { result: { current: Stack } }, actionType: LoopActionType, positionId: string, targetLeverage?: number) {
  const preview = await quote(rendered.result.current, actionType, positionId, targetLeverage)
  expect(preview.validationErrors).toEqual([])
  await act(async () => {
    await rendered.result.current.loop.executeTransaction(preview.intent, preview.reviewed!, preview)
  })
  return preview
}

const opening = (amountUsd: number) => `${SANDBOX_OPENING_PREFIX}${MARKET}:${amountUsd}`

describe("Sandbox Loop adapter", () => {
  it("exposes an opened loop to the session, and Deleverage and Close act on it", async () => {
    const rendered = await mountStack()
    expect(positionIn(rendered.result.current)).toBeNull()

    await run(rendered, "loop", opening(2_000), 2)
    await waitFor(() => expect(positionIn(rendered.result.current)).not.toBeNull())
    const opened = positionIn(rendered.result.current)!
    expect(opened.leverage).toBeCloseTo(2, 1)
    expect(opened.debtValueUsd).toBeGreaterThan(0)

    await run(rendered, "deleverage", opened.id, 1.5)
    await waitFor(() => expect(positionIn(rendered.result.current)!.leverage).toBeCloseTo(1.5, 1))

    await run(rendered, "close", opened.id)
    await waitFor(() => expect(positionIn(rendered.result.current)).toBeNull())
  }, 30_000)

  it("raises an open loop on its own equity and stops at the market's maximum leverage", async () => {
    const rendered = await mountStack()
    await run(rendered, "loop", opening(2_000), 1.5)
    await waitFor(() => expect(positionIn(rendered.result.current)).not.toBeNull())
    const before = positionIn(rendered.result.current)!
    const equityBefore = before.collateralValueUsd - before.debtValueUsd
    const max = marketOf(rendered.result.current).maxLeverage

    await run(rendered, "loop", before.id, max)
    await waitFor(() => expect(positionIn(rendered.result.current)!.leverage).toBeGreaterThan(max - 0.05))
    const after = positionIn(rendered.result.current)!
    // One position, the same equity (less the loop's swap cost), more debt.
    expect(rendered.result.current.loop.positions.filter((entry) => entry.marketSlug === MARKET)).toHaveLength(1)
    expect(after.collateralValueUsd - after.debtValueUsd).toBeLessThanOrEqual(equityBefore + 0.01)
    expect(after.collateralValueUsd - after.debtValueUsd).toBeGreaterThan(equityBefore * 0.95)
    expect(after.debtValueUsd).toBeGreaterThan(before.debtValueUsd)

    // At the maximum there is nothing left to loop.
    const again = await quote(rendered.result.current, "loop", after.id, max)
    expect(again.allowed).toBe(false)
    expect(again.validationErrors).toEqual([SANDBOX_LOOP_MESSAGES.atMax])
  }, 30_000)

  it("rejects what the engine rejects instead of reporting a loop that never opened", async () => {
    const rendered = await mountStack()
    const market = marketOf(rendered.result.current)
    const tooHigh = await quote(rendered.result.current, "loop", opening(2_000), market.maxLeverage + 1)
    expect(tooHigh.allowed).toBe(false)
    expect(tooHigh.validationErrors).toEqual([SANDBOX_LOOP_MESSAGES.aboveMax])
    await expect(
      rendered.result.current.loop.executeTransaction(tooHigh.intent, tooHigh.reviewed!, tooHigh),
    ).rejects.toThrow(SANDBOX_LOOP_MESSAGES.aboveMax)
    expect(positionIn(rendered.result.current)).toBeNull()
  }, 30_000)
  /** The wallet's engine rows handed to the multiply session, as the tab's live queries do after every write. */
  async function hydrate(rendered: { result: { current: Stack } }) {
    const positions: any = await engine.runQuery("sandbox/transactions:getPositions", { wallet: SANDBOX_WALLET })
    const balances: any = await engine.runQuery("wallet/productBalances:listForWallet", { wallet: SANDBOX_WALLET })
    act(() =>
      (rendered.result.current.multiply as any).hydrateWalletData({
        positions,
        transactions: [],
        multiplyBalances: balances.multiply,
        balances: balances.liquid,
      }),
    )
    await waitFor(() => expect(positionIn(rendered.result.current)).not.toBeNull())
  }

  async function walletEth() {
    const balances: any = await engine.runQuery("wallet/productBalances:listForWallet", { wallet: SANDBOX_WALLET })
    return (balances.liquid as any[]).filter((row) => row.assetId === "eth").reduce((sum, row) => sum + row.amount, 0)
  }

  // SQ4: Loop on a loop the wallet holds only re-levered its own equity; the Collateral field was read-only.
  it("adds wallet collateral to an open loop at the chosen leverage", async () => {
    const rendered = await mountStack()
    await run(rendered, "loop", opening(2_000), 1.5)
    await waitFor(() => expect(positionIn(rendered.result.current)).not.toBeNull())
    await hydrate(rendered)
    const before = positionIn(rendered.result.current)!
    const equityBefore = before.collateralValueUsd - before.debtValueUsd
    const ethBefore = await walletEth()

    // $1,000 more at the loop's own leverage: the leverage holds, the equity grows by the top-up.
    const topUp = sandboxAddingPosition(before, 1_000)
    const preview = await run(rendered, "loop", topUp.id, Number(before.leverage.toFixed(2)))
    expect(preview.before.collateralValueUsd).toBeCloseTo(before.collateralValueUsd, 0)
    expect(preview.after.collateralValueUsd).toBeGreaterThan(before.collateralValueUsd + 1_000)
    await waitFor(() =>
      expect(positionIn(rendered.result.current)!.collateralValueUsd).toBeGreaterThan(before.collateralValueUsd + 1_000),
    )
    const after = positionIn(rendered.result.current)!
    expect(rendered.result.current.loop.positions.filter((entry) => entry.marketSlug === MARKET)).toHaveLength(1)
    expect(after.collateralValueUsd - after.debtValueUsd).toBeGreaterThan(equityBefore + 950)
    expect(after.leverage).toBeCloseTo(before.leverage, 1)
    expect(await walletEth()).toBeLessThan(ethBefore)
  }, 30_000)

  it("charges a top-up and a raise for the newly borrowed amount only, at the listed market's rates", async () => {
    const rendered = await mountStack()
    const opened = await run(rendered, "loop", opening(2_000), 1.5)
    await waitFor(() => expect(positionIn(rendered.result.current)).not.toBeNull())
    await hydrate(rendered)
    const before = positionIn(rendered.result.current)!
    const rate = opened.executionCostUsd / opened.amounts.borrowedUsd

    const topUp = await quote(rendered.result.current, "loop", sandboxAddingPosition(before, 1_000).id, 1.5)
    expect(topUp.executionCostUsd / topUp.amounts.borrowedUsd).toBeCloseTo(rate, 4)
    expect(topUp.executionCostUsd).toBeLessThan(opened.executionCostUsd)

    const raise = await run(rendered, "loop", before.id, 2)
    expect(raise.executionCostUsd / raise.amounts.borrowedUsd).toBeLessThan(rate * 1.5)
    const equity = (side: { collateralValueUsd: number; debtValueUsd: number }) => side.collateralValueUsd - side.debtValueUsd
    expect(equity(raise.before) - equity(raise.after)).toBeCloseTo(raise.executionCostUsd, 6)
    await waitFor(() => expect(positionIn(rendered.result.current)!.debtValueUsd).toBeCloseTo(raise.after.debtValueUsd, 2))
    // The ledger's loop is the one the review stated, and Portfolio's Net APY is the receipt's.
    await hydrate(rendered)
    const after = positionIn(rendered.result.current)!
    expect(equity(after)).toBeCloseTo(equity(raise.after), 1)
    const market = marketOf(rendered.result.current)
    expect(raise.after.netApy).toBeCloseTo(loopNetApy(market.swapFeeApr, market.debt.borrowApy, after.leverage), 5)
  }, 30_000)

  it("leaves room for its fee, in the same token, at Max", () => {
    const feeOn = (amountUsd: number, leverage: number, open = { collateralValueUsd: 0, debtValueUsd: 0 }) =>
      frontendFeeUsd("loop", leverage * (equityOf(open) + amountUsd) - (open.collateralValueUsd + amountUsd))
    const equityOf = (open: { collateralValueUsd: number; debtValueUsd: number }) => open.collateralValueUsd - open.debtValueUsd
    const max = sandboxLoopMaxUsd(26_410.93, 3.7)
    expect(max).toBeLessThan(26_410.93)
    expect(max + feeOn(max, 3.7)).toBeCloseTo(26_410.93, 4)
    const open = { collateralValueUsd: 18_383, debtValueUsd: 13_414.75 }
    const added = sandboxLoopMaxUsd(5_000, 3.7, open)
    expect(added + feeOn(added, 3.7, open)).toBeCloseTo(5_000, 4)
    // Nothing borrowed, nothing charged; an empty wallet adds nothing.
    expect(sandboxLoopMaxUsd(5_000, 1)).toBe(5_000)
    expect(sandboxLoopMaxUsd(0, 3)).toBe(0)
  })

  it("refuses a top-up above the wallet's balance without a liquidation warning (SQ20)", async () => {
    const rendered = await mountStack()
    await run(rendered, "loop", opening(2_000), 1.5)
    await waitFor(() => expect(positionIn(rendered.result.current)).not.toBeNull())
    await hydrate(rendered)
    const before = positionIn(rendered.result.current)!
    const preview = await quote(rendered.result.current, "loop", sandboxAddingPosition(before, 1e9).id, 2)
    expect(preview.allowed).toBe(false)
    expect(preview.validationErrors).toContain(SANDBOX_LOOP_MESSAGES.balance)
    expect(preview.riskLabel).not.toBe("danger")
  }, 30_000)

  // SQ3: closing a loop returned its equity to a Multiply bucket, never to the wallet's ETH.
  it("returns a closed loop's collateral to the wallet", async () => {
    const rendered = await mountStack()
    const ethBefore = await walletEth()
    await run(rendered, "loop", opening(2_000), 2)
    await waitFor(() => expect(positionIn(rendered.result.current)).not.toBeNull())
    expect(await walletEth()).toBeLessThan(ethBefore)

    await run(rendered, "close", positionIn(rendered.result.current)!.id)
    await waitFor(() => expect(positionIn(rendered.result.current)).toBeNull())
    // Back within the loop's swap cost.
    expect(await walletEth()).toBeGreaterThan(ethBefore * 0.98)
  }, 30_000)
})
