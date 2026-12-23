/* eslint-disable @typescript-eslint/no-explicit-any */
import { roundBps, tenureDiscountBps } from "@/convex/lib/fees"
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

/** What the rewards reads answer before the engine has (a server render) or when it cannot. */
const NO_POINTS = {
  earnedPoints: 0,
  completedQuests: [] as string[],
  historyChecked: true,
  availablePoints: 0,
  redemption: DEFAULT_REDEMPTION,
  activeRedemptions: [] as { bps: number; endsAt: number }[],
}
const NO_PAGE = { page: [], isDone: true, continueCursor: "" }
const NO_REFERRALS = { code: null, invited: 0, active: 0, invitees: [] }

export const SANDBOX_TRANSLATIONS: Record<string, Translation> = {
  /** Lend list sparklines: the tail of each market's supply-APY history, from the one small file that holds them all. */
  "markets:getLendSparklines": async ({ slugs }, ctx) => {
    const tails = (await ctx.read("markets:getLendApyTails", {})) as Record<string, Array<{ t: string; v: number }>> | null
    return ((slugs as string[]) ?? []).flatMap((slug) => {
      const tail = tails?.[slug]
      if (!tail?.length) return []
      return [{ slug, points: tail.map((point) => point.v), timestamps: tail.map((point) => Date.parse(`${point.t}T00:00:00Z`)) }]
    })
  },

  /**
   * The Activity History's "Show more" (services/convex `markets.getTransactionsPage`): the market's snapshot activity
   * after the row `after`, a page at a time, with the id the next page starts after (null at the end).
   */
  "markets:getTransactionsPage": async ({ scope, slug, after, limit }, ctx) => {
    const all = ((await ctx.read("markets:getRecentTransactions", { scope, slug })) as Array<{ id: string }> | null) ?? []
    const take = Math.min(Math.max(Math.floor(typeof limit === "number" ? limit : 12), 1), 50)
    const start = after ? all.findIndex((row) => row.id === after) + 1 : 0
    if (after && start === 0) return { rows: [], next: null }
    const rows = all.slice(start, start + take)
    return { rows, next: start + take < all.length ? (rows.at(-1)?.id ?? null) : null }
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
   * Rewards: the Sandbox wallet's points, completed quests and fee discounts. The Sandbox engine works them out from
   * the wallet's simulated history the way services/convex awards them on a chain (sandbox-engine
   * sandbox/rewardsPoints.ts), so the Rewards page, the Dashboard and the Redeem page read real figures.
   */
  "wallet/rewards:summary": async ({ wallet }, ctx) =>
    (ctx.hasEngine ? await ctx.read("sandbox/rewards:getPoints", { wallet }).catch(() => null) : null) ?? NO_POINTS,
  /** The awards and redemptions behind those points, newest first, in the pages `usePaginatedQuery` reads. */
  "wallet/rewards:history": async ({ wallet, paginationOpts }, ctx) =>
    (ctx.hasEngine
      ? await ctx.read("sandbox/rewards:listPointsHistory", { wallet, paginationOpts }).catch(() => null)
      : null) ?? NO_PAGE,
  /** The Sandbox wallet's invite code (its Sandbox referral link), the friends it invited and what they did. */
  "wallet/referrals:summary": async ({ wallet }, ctx) =>
    (ctx.hasEngine ? await ctx.read("sandbox/rewards:getReferrals", { wallet }).catch(() => null) : null) ??
    NO_REFERRALS,
  /** The referral leaderboard: seeded referrers, with the Sandbox wallet's own rank. */
  "wallet/referrals:leaderboard": async ({ wallet }, ctx) =>
    (ctx.hasEngine
      ? await ctx.read("sandbox/rewards:getReferralLeaderboard", wallet ? { wallet } : {}).catch(() => null)
      : null) ?? { rows: [], me: null },

  /**
   * "Member since": the Sandbox wallet's first visit (its rewards state's first login). Its fee discount is worked out
   * as services/convex does on a chain: the tenure discount for that membership plus what it redeemed points for in
   * this tab, so the Wallet card shows a real figure (0 bps for a new member) and a redemption lowers the fee rows.
   */
  "wallet/membership:get": async ({ wallet }, ctx) => {
    if (!ctx.hasEngine) return null
    const row = await ctx.read("sandbox/rewards:getState", { wallet }).catch(() => null)
    const firstLoginAt = row?.stateJson ? Number(JSON.parse(row.stateJson).firstLoginAt) : NaN
    if (!(Number.isFinite(firstLoginAt) && firstLoginAt > 0)) return null
    const points = await ctx.read("sandbox/rewards:getPoints", { wallet }).catch(() => null)
    const held = Array.isArray(points?.activeRedemptions)
      ? roundBps(points.activeRedemptions.reduce((sum: number, redemption: { bps: number }) => sum + redemption.bps, 0))
      : 0
    return { sinceMs: firstLoginAt, discountBps: roundBps(tenureDiscountBps(firstLoginAt, Date.now()) + held) }
  },
  /**
   * The band markets of the Sandbox Borrow pools: a Full range and a Custom range market per pool, built from the
   * snapshot's pool rows (`sandbox-mode/collateral-bands`), on the requested chain when one is given.
   */
  "collateralMarkets:list": async ({ chainId }, ctx) => {
    const rows = await ctx.read("markets:listBorrowMarketSnapshots", {}).catch(() => null)
    return sandboxCollateralMarketDocs(Array.isArray(rows) ? rows : [], typeof chainId === "number" ? chainId : undefined)
  },
  // The slim list the live subscribers read: the same Sandbox rows.
  "collateralMarkets:listForWallet": async ({ chainId }, ctx) => {
    const rows = await ctx.read("markets:listBorrowMarketSnapshots", {}).catch(() => null)
    return sandboxCollateralMarketDocs(Array.isArray(rows) ? rows : [], typeof chainId === "number" ? chainId : undefined)
  },
  "collateralMarkets:listLite": async ({ chainId }, ctx) => {
    const rows = await ctx.read("markets:listBorrowMarketSnapshots", {}).catch(() => null)
    return sandboxCollateralMarketDocs(Array.isArray(rows) ? rows : [], typeof chainId === "number" ? chainId : undefined)
  },
  // The default front-end fee rules apply (the module's own defaults).
  "frontendFee:getConfig": () => null,
}

/** Mutations of the app that have no Sandbox effect (a referral attribution, intents). */
export const SANDBOX_NOOP_MUTATIONS = new Set([
  "wallet/referrals:attribute",
  "intents:submit",
])

export type SandboxWriteContext = {
  /** Snapshot or engine read under the Sandbox's own path. */
  read(path: string, args?: Record<string, unknown>): Promise<any>
  /** Engine mutation under the Sandbox's own path. */
  write(path: string, args?: Record<string, unknown>): Promise<any>
}

type WriteTranslation = (args: Record<string, any>, ctx: SandboxWriteContext) => Promise<unknown>

/**
 * The app's rewards writes, run as simulated actions on the Sandbox engine for the Sandbox wallet: redeeming points for
 * a fee discount, a quest the Rewards page saw (the risk primer, the invite link), pinning a market, and the invite code.
 */
export const SANDBOX_MUTATION_TRANSLATIONS: Record<string, WriteTranslation> = {
  "wallet/redemptions:redeem": ({ wallet, steps }, ctx) => ctx.write("sandbox/rewards:redeemPoints", { wallet, steps }),
  "wallet/clientQuests:record": ({ wallet, questId }, ctx) =>
    ctx.write("sandbox/rewards:recordQuest", { wallet, questId }),
  "wallet/pinnedMarkets:pin": ({ wallet, scope, slug }, ctx) =>
    ctx.write("sandbox/rewards:pinMarket", { wallet, scope, slug }),
  // Settings → Display name, kept in the engine's profile so the greetings read it. The other synced preferences stay
  // in this browser's storage (the engine's profile has no field for them), so a save without a name writes nothing.
  "wallet/profiles:savePreferences": async ({ preferences }, ctx) =>
    typeof preferences?.name === "string"
      ? ctx.write("wallet/profiles:savePreferences", { preferences: { name: preferences.name } })
      : null,
  // The Sandbox wallet's code never changes, so asking for it is a read: no write, no re-render of every screen.
  "wallet/referrals:myCode": async ({ wallet }, ctx) => ({
    code: (await ctx.read("sandbox/rewards:getReferrals", { wallet }))?.code ?? null,
  }),
}
