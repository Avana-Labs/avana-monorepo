import { connection } from "next/server"
import type { Metadata } from "next"
import { SchemaMarkup, buildWebPageSchema } from "@/app/components/seo/schema"
import { fetchLoopPage } from "@/app/lib/loop-system/data-server"
import { buildSeoMetadata } from "@/app/lib/seo-metadata"
import { SITE_URL } from "@/app/lib/site-url"
import { PageTransition } from "@/app/components/page-transition"
import { localizedTitle } from "@/app/lib/i18n/server-title"
import { loadChainMarketAddresses } from "@/app/lib/market-address/server"

const DESCRIPTION = "Lever pledged Uniswap v4 LP positions in one transaction."

export async function generateMetadata(): Promise<Metadata> {
  return buildSeoMetadata({
    title: await localizedTitle("Leverage"),
    description: DESCRIPTION,
    path: "/leverage",
    index: true,
    keywords: ["leverage LP positions", "leveraged liquidity", "Uniswap v4", "Aave v4"],
  })
}

export default async function LoopPage() {
  await connection()
  const schema = (
    <SchemaMarkup data={buildWebPageSchema({ name: "Leverage", description: DESCRIPTION, url: `${SITE_URL}/leverage` })} />
  )

  const [pageData, { LoopClient }] = await Promise.all([
    loadChainMarketAddresses().then(() => fetchLoopPage()),
    import("./loop-client"),
  ])

  return (
    <PageTransition>
      <>
        {schema}
        <LoopClient pageData={pageData} />
      </>
    </PageTransition>
  )
}
