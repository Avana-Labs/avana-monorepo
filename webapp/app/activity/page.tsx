import { connection } from "next/server"
import type { Metadata } from "next"
import { PageTransition } from "@/app/components/page-transition"
import { buildSeoMetadata } from "@/app/lib/seo-metadata"
import { ActivityPageContent } from "./activity-page-content"
import { localizedTitle } from "@/app/lib/i18n/server-title"

/**
 * The wallet's full Activity (check 108, Josue 17 Dec: "View all" from the Portfolio's Activity rail): every row, a
 * page at a time, filtered by product. Like every account page it stays out of the index.
 */
export async function generateMetadata(): Promise<Metadata> {
  return buildSeoMetadata({
    title: await localizedTitle("Activity"),
    description: "Every transaction your wallet made on Avana.",
    path: "/activity",
    keywords: ["Avana activity", "transactions", "history"],
  })
}

export default async function ActivityPage() {
  // Render per request (see `instant` in app/layout.tsx).
  await connection()

  return (
    <PageTransition>
      <div className="bg-background">
        <main className="container mx-auto px-3 py-6 sm:px-4 md:py-10">
          <div className="mx-auto max-w-[1120px]">
            <ActivityPageContent />
          </div>
        </main>
      </div>
    </PageTransition>
  )
}
