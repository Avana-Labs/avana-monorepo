import { canonicalPriceUsd } from "@/app/lib/prices/canonical"
import { formatTokenPrice } from "@/app/lib/prices/format"

type DetailQuickStat = {
  id: string
  value: string
  delta?: unknown
}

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

type DetailContentOverlay = {
  description: string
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
  clearWhenMissing?: boolean
}

function isLegacyLendFaqs(faqs: ReadonlyArray<FaqEntry>): boolean {
  return faqs.some((faq) => /^What is supplying /.test(faq.question))
}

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
      governanceParameters:
        changelog && changelog.length > 0
          ? { parameters: detail.about.governanceParameters?.parameters ?? [], changelog: [...changelog] }
          : detail.about.governanceParameters,
    },
    faqs: content.faqs.length > 0 && !isLegacyLendFaqs(content.faqs) ? [...content.faqs] : detail.faqs,
  } as T
}
