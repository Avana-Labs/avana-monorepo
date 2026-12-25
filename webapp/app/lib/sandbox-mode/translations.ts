/* eslint-disable @typescript-eslint/no-explicit-any */
import { roundBps, tenureDiscountBps } from "@/convex/lib/fees"
import { DEFAULT_REDEMPTION } from "@/convex/lib/redemptionRules"
import { sandboxCollateralMarketDocs } from "./collateral-bands"

export type SandboxReadContext = {
  read(path: string, args?: Record<string, unknown>): Promise<any>
  hasEngine: boolean
}

type Translation = (args: Record<string, any>, ctx: SandboxReadContext) => Promise<unknown> | unknown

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
  "markets:getLendSparklines": async ({ slugs }, ctx) => {
    const tails = (await ctx.read("markets:getLendApyTails", {})) as Record<string, Array<{ t: string; v: number }>> | null
    return ((slugs as string[]) ?? []).flatMap((slug) => {
      const tail = tails?.[slug]
      if (!tail?.length) return []
      return [{ slug, points: tail.map((point) => point.v), timestamps: tail.map((point) => Date.parse(`${point.t}T00:00:00Z`)) }]
    })
  },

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

  "wallet/activity:listForWallet": ({ paginationOpts }) =>
    paginationOpts ? { page: [], isDone: true, continueCursor: "" } : [],
  "wallet/history:older": () => ({ status: "ok", next: null, rows: [] }),

  "wallet/rewards:summary": async ({ wallet }, ctx) =>
    (ctx.hasEngine ? await ctx.read("sandbox/rewards:getPoints", { wallet }).catch(() => null) : null) ?? NO_POINTS,
  "wallet/rewards:history": async ({ wallet, paginationOpts }, ctx) =>
    (ctx.hasEngine
      ? await ctx.read("sandbox/rewards:listPointsHistory", { wallet, paginationOpts }).catch(() => null)
      : null) ?? NO_PAGE,
  "wallet/referrals:summary": async ({ wallet }, ctx) =>
    (ctx.hasEngine ? await ctx.read("sandbox/rewards:getReferrals", { wallet }).catch(() => null) : null) ??
    NO_REFERRALS,
  "wallet/referrals:leaderboard": async ({ wallet }, ctx) =>
    (ctx.hasEngine
      ? await ctx.read("sandbox/rewards:getReferralLeaderboard", wallet ? { wallet } : {}).catch(() => null)
      : null) ?? { rows: [], me: null },

  /** Its fee discount is worked out as services/convex does on a chain: the tenure discount for that membership plus what it redeemed points for in this tab, so the Wallet card shows a real figure (0 bps for a new member) and a redemption lowers the fee rows. */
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
  "collateralMarkets:list": async ({ chainId }, ctx) => {
    const rows = await ctx.read("markets:listBorrowMarketSnapshots", {}).catch(() => null)
    return sandboxCollateralMarketDocs(Array.isArray(rows) ? rows : [], typeof chainId === "number" ? chainId : undefined)
  },
  "collateralMarkets:listForWallet": async ({ chainId }, ctx) => {
    const rows = await ctx.read("markets:listBorrowMarketSnapshots", {}).catch(() => null)
    return sandboxCollateralMarketDocs(Array.isArray(rows) ? rows : [], typeof chainId === "number" ? chainId : undefined)
  },
  "collateralMarkets:listLite": async ({ chainId }, ctx) => {
    const rows = await ctx.read("markets:listBorrowMarketSnapshots", {}).catch(() => null)
    return sandboxCollateralMarketDocs(Array.isArray(rows) ? rows : [], typeof chainId === "number" ? chainId : undefined)
  },
  "frontendFee:getConfig": () => null,
}

export const SANDBOX_NOOP_MUTATIONS = new Set([
  "wallet/referrals:attribute",
  "intents:submit",
])

export type SandboxWriteContext = {
  read(path: string, args?: Record<string, unknown>): Promise<any>
  write(path: string, args?: Record<string, unknown>): Promise<any>
}

type WriteTranslation = (args: Record<string, any>, ctx: SandboxWriteContext) => Promise<unknown>

export const SANDBOX_MUTATION_TRANSLATIONS: Record<string, WriteTranslation> = {
  "wallet/redemptions:redeem": ({ wallet, steps }, ctx) => ctx.write("sandbox/rewards:redeemPoints", { wallet, steps }),
  "wallet/clientQuests:record": ({ wallet, questId }, ctx) =>
    ctx.write("sandbox/rewards:recordQuest", { wallet, questId }),
  "wallet/pinnedMarkets:pin": ({ wallet, scope, slug }, ctx) =>
    ctx.write("sandbox/rewards:pinMarket", { wallet, scope, slug }),
  "wallet/profiles:savePreferences": async ({ preferences }, ctx) =>
    typeof preferences?.name === "string"
      ? ctx.write("wallet/profiles:savePreferences", { preferences: { name: preferences.name } })
      : null,
  // The Sandbox wallet's code never changes, so asking for it is a read: no write, no re-render of every screen.
  "wallet/referrals:myCode": async ({ wallet }, ctx) => ({
    code: (await ctx.read("sandbox/rewards:getReferrals", { wallet }))?.code ?? null,
  }),
}
