/**
 * The parts pages load late (charts, lower sections, forms, pickers, menus), the most used first. A page that arrives
 * before its parts shows grey bars in their place, so they come behind the first page, one at a time: running them all
 * together would hold up a scroll or a click.
 */
const PARTS: readonly (() => Promise<unknown>)[] = [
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
