/**
 * The main pages' own code, by address, and the market pages'. A page fetched ahead has its code downloaded but not
 * yet run: run here, behind the first page, a first click on it does not wait for that.
 */
export const PAGE_CODE: Record<string, () => Promise<unknown>> = {
  "/": () => import("@/app/components/home-page-client"),
  "/borrow": () => import("@/app/borrow/borrow-page-client"),
  "/earn": () => import("@/app/earn/lend-client"),
  "/loop": () => import("@/app/loop/loop-client"),
  "/portfolio": () => import("@/app/portfolio-2/portfolio-2-content"),
  "/umbrella": () => import("@/app/umbrella/umbrella-workspace"),
  "/rewards": () => import("@/app/rewards/rewards-page-client"),
  "/ask": () => import("@/app/ask/ask-page-client"),
  "/borrow/collateral/*": () => import("@/app/borrow/collateral/[marketId]/page-client-shell"),
  "/earn/assets/*": () => import("@/app/earn/assets/[marketId]/page-client-shell"),
  "/loop/markets/*": () => import("@/app/loop/markets/[marketId]/page-client-shell"),
  "/borrow/assets/*": () => import("@/app/borrow/assets/[assetId]/asset-detail-client"),
}

/**
 * The parts pages load late (charts, lower sections, forms, pickers, menus), the most used first. A page that arrives
 * before its parts shows grey bars in their place, so they come behind the first page, one at a time: running them all
 * together would hold up a scroll or a click.
 */
const LATE_PARTS: readonly (() => Promise<unknown>)[] = [
  () => import("@/app/components/charts/hero-area-chart"),
  () => import("@/app/borrow/_detail/pool-sections/RiskSection"),
  () => import("@/app/borrow/collateral/[marketId]/pool-analytics-stack"),
  () => import("@/app/earn/assets/[marketId]/lend-analytics-stack"),
  () => import("@/app/loop/markets/[marketId]/loop-analytics-stack"),
  () => import("@/app/borrow/assets/[assetId]/asset-analytics-stack"),
  () => import("@/app/borrow/_detail/asset-sections/InterestRateModelCard"),
  () => import("@/app/components/action-page/borrow-action-page-client"),
  () => import("@/app/components/action-page/lend-action-page-client"),
  () => import("@/app/components/action-page/loop-action-page-client"),
  () => import("@/app/components/action-page/action-page-client"),
  () => import("@/app/components/action-page/asset-menu-sheet"),
  () => import("@/app/components/home/token-picker-dialog"),
  () => import("@/app/swap/swap-asset-picker-dialog"),
  () => import("@/app/portfolio-2/portfolio-2-client"),
  () => import("@/app/ask/ask-ai-page-client"),
  () => import("@/app/components/search-command"),
  () => import("@/app/components/mobile-menu"),
]

/**
 * The pages first: a first click needs their code before anything else. Not in development, where it would compile
 * every page the moment the first one loads.
 */
const PARTS: readonly (() => Promise<unknown>)[] =
  process.env.NODE_ENV === "production" ? [...Object.values(PAGE_CODE), ...LATE_PARTS] : LATE_PARTS

const idle = () =>
  new Promise<void>((resolve) => {
    if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(() => resolve(), { timeout: 1_000 })
    else window.setTimeout(resolve, 50)
  })

let started = false

export async function warmCode(parts = PARTS): Promise<void> {
  if (started) return
  started = true
  for (const load of parts) {
    await idle()
    // One that fails is loaded by its page as ever.
    await load().catch(() => undefined)
  }
}
