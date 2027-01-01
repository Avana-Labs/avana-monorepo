export const PAGE_CODE: Record<string, () => Promise<unknown>> = {
  "/": () => import("@/app/components/home-page-client"),
  "/borrow": () => import("@/app/borrow/borrow-page-client"),
  "/earn": () => import("@/app/earn/lend-client"),
  "/leverage": () => import("@/app/leverage/loop-client"),
  "/portfolio": () => import("@/app/portfolio-2/portfolio-2-content"),
  "/umbrella": () => import("@/app/umbrella/umbrella-workspace"),
  "/rewards": () => import("@/app/rewards/rewards-page-client"),
  "/ask": () => import("@/app/ask/ask-page-client"),
  "/borrow/*/collateral/*/*": () => import("@/app/borrow/[network]/collateral/[spoke]/[pair]/page-client-shell"),
  "/earn/*/*": () => import("@/app/earn/[network]/[token]/page-client-shell"),
  "/leverage/*/*/*": () => import("@/app/leverage/[network]/[spoke]/[pair]/page-client-shell"),
  "/borrow/*/borrowable/*/*": () => import("@/app/borrow/[network]/borrowable/[spoke]/[token]/asset-detail-client"),
}

const LATE_PARTS: readonly (() => Promise<unknown>)[] = [
  () => import("@/app/components/charts/hero-area-chart"),
  () => import("@/app/borrow/_detail/pool-sections/RiskSection"),
  () => import("@/app/borrow/[network]/collateral/[spoke]/[pair]/pool-analytics-stack"),
  () => import("@/app/earn/[network]/[token]/lend-analytics-stack"),
  () => import("@/app/leverage/[network]/[spoke]/[pair]/loop-analytics-stack"),
  () => import("@/app/borrow/[network]/borrowable/[spoke]/[token]/asset-analytics-stack"),
  () => import("@/app/borrow/_detail/asset-sections/InterestRateModelCard"),
  () => import("@/app/components/action-page/borrow-action-page-client"),
  () => import("@/app/components/action-page/lend-action-page-client"),
  () => import("@/app/components/action-page/loop-action-page-client"),
  () => import("@/app/components/action-page/action-page-client"),
  () => import("@/app/components/action-page/asset-menu-sheet"),
  () => import("@/app/components/home/token-picker-dialog"),
  () => import("@/app/actions/swap/swap-asset-picker-dialog"),
  () => import("@/app/portfolio-2/portfolio-2-client"),
  () => import("@/app/ask/ask-ai-page-client"),
  () => import("@/app/components/search-command"),
  () => import("@/app/components/mobile-menu"),
]

const PARTS: readonly (() => Promise<unknown>)[] =
  process.env.NODE_ENV === "production" ? [...Object.values(PAGE_CODE), ...LATE_PARTS] : LATE_PARTS

const idle = () =>
  new Promise<void>((resolve) => {
    if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(() => resolve(), { timeout: 1_000 })
    else window.setTimeout(resolve, 50)
  })

const segmentsOf = (path: string) => path.split("/").filter(Boolean)

// The key of the page code that serves an address, or null: "/earn/sandbox/usdc" is the Earn detail page's.
export function pageCodeKeyOf(href: string): string | null {
  // An action's address is its market page's with `?action=`, and the action route serves it.
  if (/[?&]action=/.test(href)) return null
  const segments = segmentsOf(href.split(/[?#]/)[0] ?? "")
  for (const key of Object.keys(PAGE_CODE)) {
    const pattern = segmentsOf(key)
    if (pattern.length === segments.length && pattern.every((part, at) => part === "*" || part === segments[at])) return key
  }
  return null
}

/** Starts loading the code of the page a link opens: begun on a hover, focus or touch, it is on its way before the press lands. */
export function loadPageCode(href: string): void {
  const key = pageCodeKeyOf(href)
  if (key) void PAGE_CODE[key]!().catch(() => undefined)
}

/** The pages a list's rows open: their code goes first, as a row is the likeliest next press there. */
const ROWS_OPEN: Record<string, readonly string[]> = {
  "/earn": ["/earn/*/*"],
  "/borrow": ["/borrow/*/collateral/*/*", "/borrow/*/borrowable/*/*"],
  "/leverage": ["/leverage/*/*/*"],
}

/** `parts` with the code of the pages `pathname`'s rows open moved to the front. */
export function partsFrom(pathname: string, parts: readonly (() => Promise<unknown>)[]): readonly (() => Promise<unknown>)[] {
  const first = (ROWS_OPEN[pathname] ?? []).map((key) => PAGE_CODE[key]!).filter((part) => parts.includes(part))
  return first.length === 0 ? parts : [...first, ...parts.filter((part) => !first.includes(part))]
}

let started = false

export async function warmCode(parts = PARTS, pathname = ""): Promise<void> {
  if (started) return
  started = true
  for (const load of partsFrom(pathname, parts)) {
    await idle()
    await load().catch(() => undefined)
  }
}
