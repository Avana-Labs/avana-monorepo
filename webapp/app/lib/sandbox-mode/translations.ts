/* eslint-disable @typescript-eslint/no-explicit-any */
import { DEFAULT_REDEMPTION } from "@/convex/lib/redemptionRules"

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

/** Sandbox activity kinds as the app's wallet activity names them, per product. */
const LEND_KIND: Record<string, string> = { deposit: "supply", supply: "supply", withdraw: "withdraw" }
const BORROW_KIND: Record<string, string> = {
  deposit: "supply",
  supply: "supply",
  withdraw: "withdraw",
  borrow: "borrow",
  repay: "repay",
  liquidation: "liquidation",
}

/** One Sandbox activity item (`sandbox/transactions:getActivity`) as an app wallet-activity row, or null. */
function activityRow(item: any) {
  const slug = typeof item.marketSlug === "string" ? item.marketSlug : null
  if (!slug || item.status !== "success") return null
  const lend = item.product === "lend" ? LEND_KIND[item.kind] : undefined
  const borrow = item.product === "borrow" ? BORROW_KIND[item.kind] : undefined
  const kind = lend ?? borrow
  if (!kind) return null
  return {
    id: String(item.id),
    at: new Date(item.at).toISOString(),
    kind,
    amountUsd: typeof item.amountUsd === "number" ? item.amountUsd : 0,
    txHash: item.hash,
    chainId: 1,
    page: { scope: lend ? "lend" : "pool", slug },
  }
}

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

  /** The Dashboard feed: the Sandbox wallet's Lend and Borrow activity (paged reads get one page with all of it). */
  "wallet/activity:listForWallet": async ({ wallet, paginationOpts }, ctx) => {
    const items = ctx.hasEngine ? ((await ctx.read("sandbox/transactions:getActivity", { wallet, limit: 200 })) ?? []) : []
    const rows = (items as any[]).map(activityRow).filter(Boolean)
    return paginationOpts ? { page: rows, isDone: true, continueCursor: "" } : rows
  },
  "wallet/history:older": () => ({ status: "ok", next: null, rows: [] }),

  /**
   * Rewards on the Dashboard: the Sandbox's reward tasks, earned and claimable amounts from its
   * rewards engine (the same figures the standalone Sandbox shows).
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

  // Fee membership and LP markets of the on-chain app: the Sandbox has neither.
  "wallet/membership:get": () => null,
  "collateralMarkets:list": () => [],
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
