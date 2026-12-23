import { connection } from "next/server"
import type { Metadata } from "next"
import { buildSeoMetadata } from "@/app/lib/seo-metadata"
import { safeInternalHref } from "@/app/lib/safe-links"
import { SwapPageClient } from "./swap-page-client"
import { PageTransition } from "@/app/components/page-transition"
import { localizedTitle } from "@/app/lib/i18n/server-title"

export async function generateMetadata(): Promise<Metadata> {
  return buildSeoMetadata({
    title: await localizedTitle("Swap"),
    description: "Swap assets on Avana.",
    path: "/swap",
    keywords: ["swap crypto", "token swap", "exchange assets", "Avana swap"],
  })
}

type SwapPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

function readParam(value: string | string[] | undefined) {
  return typeof value === "string" ? value : undefined
}

function safeReturnHref(value: string | undefined) {
  return safeInternalHref(value) ?? "/"
}

export default async function SwapPage({ searchParams }: SwapPageProps) {
  // Render per request (see `instant` in app/layout.tsx).
  await connection()
  const query = await searchParams
  return (
    <PageTransition>
      <main className="min-h-[calc(100dvh-4rem)]">
        <SwapPageClient
          initialFrom={readParam(query.from)}
          initialTo={readParam(query.to)}
          returnHref={safeReturnHref(readParam(query.return))}
        />
      </main>
    </PageTransition>
  )
}
