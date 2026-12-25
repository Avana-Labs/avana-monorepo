import { describe, expect, it } from "vitest"
import seed from "@sandbox/app/lib/sandbox-data/engine-seed.json"
import { selectStarterMarkets } from "@sandbox/app/lib/sandbox-engine/sandbox/onboarding"
import { buildStarterAllocationPlan, type StarterMarket } from "@sandbox/app/lib/sandbox-engine/sandbox/starterAllocation"
import type { LendPageData } from "@/app/lib/data/providers/lend/types"
import { withOwnDeposits } from "@/app/lib/lend-system/own-deposits"
import { SANDBOX_WALLET_ADDRESS } from "../identity"
import { STARTER_LEND_DEPOSITS } from "../starter-deposits"

const markets = (Array.isArray(seed) ? seed : Object.values(seed as object).flat()).filter(
  (row): row is StarterMarket => Boolean(row?.slug && row?.scope),
)

describe("the deposits an Earn page starts from in Sandbox", () => {
  it("are the ones the engine opens the Sandbox wallet with", () => {
    const plan = buildStarterAllocationPlan(SANDBOX_WALLET_ADDRESS, selectStarterMarkets(markets))
    expect(Object.fromEntries(STARTER_LEND_DEPOSITS.map((row) => [row.marketId, row.amountUsd]))).toEqual(
      Object.fromEntries(plan.lend.map((leg) => [leg.marketSlug, leg.amountUsd])),
    )
  })

  it("give the same totals in dollars as in the tokens the engine reports later", () => {
    const row = { symbol: "USDT", marketId: "usdt", unitPriceUsd: 0.5, totalDepositsTokens: 1_000, totalDepositsSortValue: 500, totalDepositsValue: 500 }
    const page = { markets: [{ symbol: "USDT", tvlUsd: 500, utilization: 50 }], featuredGho: null, assetGroups: [{ title: "", rows: [row] }] } as unknown as LendPageData
    const first = withOwnDeposits(page, [{ marketId: "usdt", amount: 0, amountUsd: 100 }])
    const later = withOwnDeposits(page, [{ marketId: "usdt", amount: 200 }])
    expect(first).toEqual(later)
    expect(first.markets[0]!.tvlUsd).toBe(600)
  })
})
