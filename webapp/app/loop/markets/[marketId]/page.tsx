import { connection } from "next/server"
import { OpenInNetwork } from "@/app/components/network-mode/open-in-network"
import { SandboxOnlyMarket } from "@/app/components/network-mode/sandbox-only-market"
import { networkWithoutSandboxMarket } from "@/app/lib/sandbox-mode/sandbox-only-market"
import { isSandboxRequest, networkOfMissingMarket } from "@/app/lib/network-mode/server"
import type { Metadata } from "next"
import { localizedTitle } from "@/app/lib/i18n/server-title"
import { notFound, permanentRedirect } from "next/navigation"
import { SchemaMarkup, buildBreadcrumbSchema, buildFaqSchema, buildWebPageSchema } from "@/app/components/seo/schema"
import { fetchLoopMarketDetail } from "@/app/lib/loop-system/data-server"
import type { LoopMarketDetail } from "@/app/lib/loop-system/detail"
import { translateLoopMarketTitle } from "@/app/lib/loop-system/market-labels"
import { loopAboutDescription, loopFaqs } from "@/app/lib/loop-system/content"
import { LoopMarketDetailClientShell } from "./page-client-shell"
import { buildSeoMetadata } from "@/app/lib/seo-metadata"
import { SITE_URL } from "@/app/lib/site-url"
import { PageTransition } from "@/app/components/page-transition"

type PageProps = {
  params: Promise<{ marketId: string }>
}

// The root layout's title template adds " | Avana".

/** "USDC / USDT · Borrow USDC": the pool and the debt it borrows (English, for SEO). */
function loopPageTitle(detail: LoopMarketDetail) {
  return translateLoopMarketTitle((key) => key, detail.market.pairLabel, detail.market.debt.symbol)
}
const FALLBACK_DESCRIPTION = "Explore Loop market details, leverage, swap fees and borrow rates on Avana."

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  // Render per request (see `instant` in app/layout.tsx).
  await connection()
  const { marketId } = await params
  const detail = await fetchLoopMarketDetail(marketId).catch(() => null)
  if (!detail) return { title: await localizedTitle("Page not found"), description: FALLBACK_DESCRIPTION }
  return buildSeoMetadata({
    title: `${loopPageTitle(detail)} · Loop`,
    description: loopAboutDescription(detail.market),
    path: `/loop/markets/${detail.id}`,
    index: true,
    keywords: [detail.market.pairLabel, detail.market.debt.symbol, "leveraged LP", "loop market", "Uniswap v4"],
  })
}

/** Today's id of a Sandbox loop named by its old Multiply id ("eth-gho" is now "eth-gho--gho"), when that page exists. */
async function renamedLoopMarketId(marketId: string): Promise<string | null> {
  let id = marketId.toLowerCase()
  try {
    id = decodeURIComponent(marketId).toLowerCase()
  } catch {
    // A malformed escape: the address is read as given.
  }
  if (id.includes("--") || !(await isSandboxRequest())) return null
  const { getMultiplyMarketById } = await import("@sandbox/app/lib/multiply-system/catalog")
  const market = getMultiplyMarketById(id)
  if (!market) return null
  const renamed = `${market.id}--${market.borrowAsset.symbol}`.toLowerCase()
  return (await fetchLoopMarketDetail(renamed).catch(() => null)) ? renamed : null
}

export default async function LoopMarketDetailPage({ params }: PageProps) {
  // Render per request (see `instant` in app/layout.tsx).
  await connection()
  const { marketId } = await params

  const detail = await fetchLoopMarketDetail(marketId)
  if (!detail) {
    // An id from before the debt was part of it ("eth-gho": old /multiply links, notifications already sent).
    const renamed = await renamedLoopMarketId(marketId)
    if (renamed) permanentRedirect(`/loop/markets/${renamed}`)
    // Another network's market (a shared Sepolia link in a Sandbox tab) opens there, not on a 404.
    const elsewhere = await networkOfMissingMarket(marketId)
    if (elsewhere) return <OpenInNetwork mode={elsewhere} />
    const network = await networkWithoutSandboxMarket("loop", marketId)
    if (network) return <SandboxOnlyMarket product="loop" network={network} />
    notFound()
  }
  // One page per (pool, debt): a band's slug moves to the pool's canonical one.
  if (detail.id !== decodeURIComponent(marketId)) permanentRedirect(`/loop/markets/${detail.id}`)
  const canonicalUrl = `${SITE_URL}/loop/markets/${marketId}`
  return (
    <PageTransition>
      <>
        <SchemaMarkup
          data={[
            buildWebPageSchema({
              name: `${loopPageTitle(detail)} · Avana Loop`,
              description: loopAboutDescription(detail.market),
              url: canonicalUrl,
            }),
            buildBreadcrumbSchema([
              { name: "Home", url: SITE_URL },
              { name: "Loop", url: `${SITE_URL}/loop` },
              { name: loopPageTitle(detail), url: canonicalUrl },
            ]),
            buildFaqSchema(loopFaqs(detail.market)),
          ]}
        />
        <LoopMarketDetailClientShell detail={detail} />
      </>
    </PageTransition>
  )
}
