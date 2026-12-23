import { canonicalPriceUsd } from "@/app/lib/prices/canonical"
import { formatTokenPrice } from "@/app/lib/prices/format"

type DetailQuickStat = {
  id: string
  value: string
  delta?: unknown
}

/**
 * The "Price" quick stat from the live price snapshot — the SAME price that values this token
 * everywhere else. "—" when the snapshot does not cover the token.
 */
export function injectBaselinePrice<T extends DetailQuickStat>(quickStats: T[], baseSymbol: string): T[] {
  const price = canonicalPriceUsd(baseSymbol)
  const value = price !== undefined ? formatTokenPrice(price) : "—"
  return quickStats.map((stat) => (stat.id === "price" ? { ...stat, value } : stat))
}

export function mergeAliasedQuickStats<T extends DetailQuickStat>(
  base: T[],
  convex: ReadonlyArray<{ id: string; value: string; delta?: T["delta"] }> | null,
  aliases: Record<string, string[]>,
): T[] {
  if (!convex || convex.length === 0) return base
  const byMockId = new Map<string, { value: string; delta?: T["delta"] }>()
  for (const item of convex) {
    for (const mockId of aliases[item.id] ?? [item.id]) byMockId.set(mockId, item)
  }
  return base.map((stat) => {
    const next = byMockId.get(stat.id)
    return next ? { ...stat, value: next.value, delta: next.delta ?? stat.delta } : stat
  })
}

type ChangelogEntry = {
  id: string
  parameter: string
  previous: string
  current: string
  date: string
  at?: number
  band?: string
  source: string
  executor: string
  category?: string
  href?: string
}

type GovernanceParameters = {
  parameters: Array<{ id: string; label: string; value: string; status?: string; description?: string; href?: string }>
  changelog: ChangelogEntry[]
}

type AboutContent = {
  description: string
  stats: Array<{ label: string; value: string; href?: string }>
  history: Array<{ date: string; title: string; description?: string }>
  governanceParameters?: GovernanceParameters
}

type FaqEntry = { question: string; answer: string }

/** Convex editorial content shape (`getContent`): About fields + FAQs + the rich changelog. */
type DetailContentOverlay = {
  description: string
  /** The full About text, when the listing gives one. */
  longText?: string
  stats: ReadonlyArray<AboutContent["stats"][number]>
  history: ReadonlyArray<AboutContent["history"][number]>
  faqs: ReadonlyArray<FaqEntry>
  changelog?: ReadonlyArray<ChangelogEntry>
}

type DetailWithContent = {
  about: AboutContent
  faqs: FaqEntry[]
}

type DetailContentOverlayOptions = {
  /**
   * When Convex has no listing content, clear the About stats and history; the description and the general FAQs
   * stay.
   */
  clearWhenMissing?: boolean
}

/**
 * The Earn FAQs seeded from the old template ("What is supplying USDC?"): Earn says Deposit now, so the page keeps its
 * own template's FAQs (`buildLendFaqs`) instead. A listing's own FAQs are kept.
 */
function isLegacyLendFaqs(faqs: ReadonlyArray<FaqEntry>): boolean {
  return faqs.some((faq) => /^What is supplying /.test(faq.question))
}

/** Prefer Convex editorial content (About + FAQs); keep any base-only about fields. */
export function applyDetailContentOverlay<T extends DetailWithContent>(
  detail: T,
  content: DetailContentOverlay | null | undefined,
  options: DetailContentOverlayOptions = {},
): T {
  if (!content) {
    if (!options.clearWhenMissing) return detail
    return {
      ...detail,
      about: {
        ...detail.about,
        // Every About card has a description: without listing content it keeps the product's own text.
        description: detail.about.description,
        stats: [],
        history: [],
        governanceParameters: detail.about.governanceParameters
          ? { ...detail.about.governanceParameters, changelog: [] }
          : detail.about.governanceParameters,
      },
    } as T
  }
  const changelog = content.changelog
  return {
    ...detail,
    about: {
      ...detail.about,
      description: content.longText || content.description || detail.about.description,
      stats: [...content.stats],
      history: [...content.history],
      // Prefer the Convex-seeded governance changelog when present; keep any base
      // parameters (applyRiskParametersToAbout, which runs after, refreshes them).
      governanceParameters:
        changelog && changelog.length > 0
          ? { parameters: detail.about.governanceParameters?.parameters ?? [], changelog: [...changelog] }
          : detail.about.governanceParameters,
    },
    faqs: content.faqs.length > 0 && !isLegacyLendFaqs(content.faqs) ? [...content.faqs] : detail.faqs,
  } as T
}
