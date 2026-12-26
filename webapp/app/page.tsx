import type { Metadata } from "next"
import { HomePageClient } from "@/app/components/home-page-client"
import { buildSeoMetadata } from "@/app/lib/seo-metadata"
import { PageTransition } from "@/app/components/page-transition"
import { localizedTitle } from "@/app/lib/i18n/server-title"

export async function generateMetadata(): Promise<Metadata> {
  const title = await localizedTitle("Trade")
  return {
    ...buildSeoMetadata({
      title,
      description: "Borrow against LP positions on Aave v4 and lend.",
      path: "/",
      keywords: ["Avana", "borrow LP tokens", "DeFi lending", "Aave v4"],
      index: true,
    }),
    title: { absolute: `${title} | Avana` },
  }
}

export default function HomePage() {
  return (
    <PageTransition>
      <HomePageClient />
    </PageTransition>
  )
}
