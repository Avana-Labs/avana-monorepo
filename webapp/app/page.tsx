import type { Metadata } from "next"
import { HomePageClient } from "@/app/components/home-page-client"
import { buildSeoMetadata } from "@/app/lib/seo-metadata"
import { PageTransition } from "@/app/components/page-transition"

export const metadata: Metadata = buildSeoMetadata({
  title: "Borrow Against LP Positions on Aave v4",
  description: "Borrow against LP positions on Aave v4 and lend.",
  path: "/",
  keywords: ["Avana", "borrow LP tokens", "DeFi lending", "Aave v4"],
  index: true,
})

/** The homepage opens the Swap workspace. */
export default function HomePage() {
  return (
    <PageTransition>
      <HomePageClient />
    </PageTransition>
  )
}
