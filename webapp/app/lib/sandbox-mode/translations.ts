/* eslint-disable @typescript-eslint/no-explicit-any */
import { DEFAULT_REDEMPTION } from "@/convex/lib/redemptionRules"
import { sandboxCollateralMarketDocs } from "./collateral-bands"

/**
 * Reads the app's screens make (services/convex function paths) that the Sandbox snapshot and
 * engine do not serve under the same name, answered from Sandbox data in the shape the screens
 * expect. Shared by the browser (engine + snapshot) and the server (snapshot only).
 */

export type SandboxReadContext = {
  /** Snapshot or engine read under the Sandbox's own path. */
  read(path: string, args?: Record<string, unknown>): Promise<any>
  /** True in the browser, where the engine (the visitor's wallet) is available. */
  hasEngine: boolean
}

type Translation = (args: Record<string, any>, ctx: SandboxReadContext) => Promise<unknown> | unknown

const SPARKLINE_POINTS = 24

export const SANDBOX_TRANSLATIONS: Record<string, Translation> = {
  /** Lend list sparklines: the tail of each market's supply-APY history. */
  "markets:getLendSparklines": async ({ slugs }, ctx) => {
    const rows = await Promise.all(
      ((slugs as string[]) ?? []).map(async (slug) => {
        const series = await ctx.read("markets:getLendHeroSeries", { slug, metric: "apy", range: "1M" })
        const points = (series?.points ?? []) as Array<{ t: string; v: number }>
        const tail = points.slice(-SPARKLINE_POINTS)
        if (tail.length === 0) return null
        return {
          slug,
          points: tail.map((point) => point.v),
          timestamps: tail.map((point) => Date.parse(`${point.t}T00:00:00Z`)),
        }
      }),
    )
    return rows.filter(Boolean)
  },

  // On-chain deployment reads: Sandbox actions never reach a router or the chain.
  "deployments:routers": () => null,
  "deployments:swapContractsOf": () => null,
  "deployments:explorers": () => [],

  // Submitted on-chain transactions (intents) do not exist in the Sandbox.
  "intents:listForWallet": () => [],

  /**
   * The Dashboard feed reads the Sandbox sessions' own transaction history (the same rows the
   * Sandbox engine lists), so the indexed-activity read has nothing to add.
   */
  "wallet/activity:listForWallet": ({ paginationOpts }) =>
    paginationOpts ? { page: [], isDone: true, continueCursor: "" } : [],
  "wallet/history:older": () => ({ status: "ok", next: null, rows: [] }),

  /**
   * Rewards on the Dashboard: the Sandbox's reward tasks, earned and claimable amounts from its
   * rewards engine (the same figures the Sandbox engine computes).
   */
  "wallet/rewards:summary": async ({ wallet }, ctx) => {
    const none = {
      earnedPoints: 0,
      completedQuests: [] as string[],
      historyChecked: true,
      availablePoints: 0,
      redemption: DEFAULT_REDEMPTION,
      activeRedemptions: [] as { bps: number; endsAt: number }[],
    }
    if (!ctx.hasEngine) return none
    const row = await ctx.read("sandbox/rewards:getState", { wallet }).catch(() => null)
    if (!row?.stateJson) return none
    const state = JSON.parse(row.stateJson)
    const [{ calculateRewardSummary }, { buildDefaultRewardsCatalog }] = await Promise.all([
      import("@sandbox/app/lib/rewards-engine/evaluate"),
      import("@sandbox/app/lib/rewards-engine/catalog"),
    ])
    const summary = calculateRewardSummary({
      tasks: buildDefaultRewardsCatalog(),
      wallet,
      events: state.events ?? [],
      claims: state.claims ?? [],
      now: Date.now(),
      firstLoginAt: state.firstLoginAt,
    } as any)
    return { ...none, earnedPoints: summary.totalEarnedAmount, availablePoints: summary.totalClaimableAmount }
  },

  // "Member since": the Sandbox wallet's first visit (its rewards state's first login). No fee discount in the Sandbox.
  "wallet/membership:get": async ({ wallet }, ctx) => {
    if (!ctx.hasEngine) return null
    const row = await ctx.read("sandbox/rewards:getState", { wallet }).catch(() => null)
    const firstLoginAt = row?.stateJson ? Number(JSON.parse(row.stateJson).firstLoginAt) : NaN
    return Number.isFinite(firstLoginAt) && firstLoginAt > 0 ? { sinceMs: firstLoginAt, discountBps: null } : null
  },
  /**
   * The band markets of the Sandbox Borrow pools: a Full range and a Custom range market per pool, built from the
   * snapshot's pool rows (`sandbox-mode/collateral-bands`), on the requested chain when one is given.
   */
  "collateralMarkets:list": async ({ chainId }, ctx) => {
    const rows = await ctx.read("markets:listBorrowMarketSnapshots", {}).catch(() => null)
    return sandboxCollateralMarketDocs(Array.isArray(rows) ? rows : [], typeof chainId === "number" ? chainId : undefined)
  },
  // The default front-end fee rules apply (the module's own defaults).
  "frontendFee:getConfig": () => null,
}

/** Mutations of the app that have no Sandbox effect (synced preferences, quests, intents). */
export const SANDBOX_NOOP_MUTATIONS = new Set([
  "wallet/profiles:savePreferences",
  "wallet/clientQuests:record",
  "wallet/pinnedMarkets:pin",
  "wallet/referrals:attribute",
  "intents:submit",
])
