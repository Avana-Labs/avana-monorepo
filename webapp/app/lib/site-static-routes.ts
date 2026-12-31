export type SiteRoute = {
  route: string
  priority: number
  // Whether the route belongs in the sitemap: the guest-open product routes. Onboarding-gated and utility routes are noindex, so they stay in this manifest for perf budgets but are excluded from the sitemap.
  indexable?: boolean
}

/** Shared static route manifest for build, tests, and performance budgets. */
export const SITE_STATIC_ROUTES: SiteRoute[] = [
  { route: "", priority: 1.0, indexable: true },
  { route: "/borrow", priority: 0.9, indexable: true },
  { route: "/earn", priority: 0.85, indexable: true },
  { route: "/leverage", priority: 0.84, indexable: true },
  { route: "/actions/swap", priority: 0.82 },
  { route: "/portfolio", priority: 0.72, indexable: true },
  { route: "/rewards", priority: 0.7, indexable: true },
  { route: "/support-center", priority: 0.45 },
]
