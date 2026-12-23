import { connection } from "next/server"
import type { Metadata } from "next"
import { SchemaMarkup, buildWebPageSchema } from "@/app/components/seo/schema"
import { fetchLendPage } from "@/app/lib/data/providers/lend"
import { buildSeoMetadata } from "@/app/lib/seo-metadata"
import { SITE_URL } from "@/app/lib/site-url"
import { LendClient } from "./lend-client"
import { PageTransition } from "@/app/components/page-transition"
import { localizedTitle } from "@/app/lib/i18n/server-title"

export async function generateMetadata(): Promise<Metadata> {
  return buildSeoMetadata({
    title: await localizedTitle("Earn"),
    description: "Deposit assets to the protocol and earn yield.",
    path: "/earn",
    index: true,
    keywords: ["lend crypto", "supply assets", "earn yield", "DeFi lending"],
  })
}

export default async function LendPage() {
  // Render per request (see `instant` in app/layout.tsx).
  await connection()

  const pageData = await fetchLendPage()

  return (
    <PageTransition>
      <>
        <SchemaMarkup
          data={buildWebPageSchema({
            name: "Earn",
            description: "Deposit assets to the protocol and earn yield.",
            url: `${SITE_URL}/earn`,
          })}
        />
        <LendClient pageData={pageData} />
      </>
    </PageTransition>
  )
}
