import type { Metadata } from "next"
import { HomePageClient } from "@/app/components/home-page-client"
import { buildSeoMetadata } from "@/app/lib/seo-metadata"
import { PageTransition } from "@/app/components/page-transition"

export const metadata: Metadata = {
  ...buildSeoMetadata({
    title: "Trade",
    description: "Borrow against LP positions on Aave v4 and lend.",
    path: "/",
    keywords: ["Avana", "borrow LP tokens", "DeFi lending", "Aave v4"],
    index: true,
  }),
  title: { absolute: "Trade | Avana" },
}

export default function HomePage() {
  return (
    <PageTransition>
      <HomePageClient />
    </PageTransition>
  )
}
