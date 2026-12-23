import type { Metadata } from "next"
import { buildSeoMetadata } from "@/app/lib/seo-metadata"
import { AskPageClient } from "./ask-page-client"
import { PageTransition } from "@/app/components/page-transition"
import { localizedTitle } from "@/app/lib/i18n/server-title"

export async function generateMetadata(): Promise<Metadata> {
  return buildSeoMetadata({
    title: await localizedTitle("Ask AI"),
    description: "Ask Avana about LP collateral, borrowing capacity, supported markets, and position risk.",
    path: "/ask",
    keywords: ["Avana Ask AI", "DeFi assistant", "LP collateral", "borrowing capacity"],
    index: true,
  })
}

export default function AskAIPage() {
  return (
    <PageTransition>
      <AskPageClient />
    </PageTransition>
  )
}
