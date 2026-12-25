import { connection } from "next/server"
import { headers } from "next/headers"
import { ActionLinkGate, RememberActionLink } from "@/app/components/action-page/action-link-gate"
import { openedFromApp } from "@/app/lib/action-system/opened-from-app"
import type { Metadata } from "next"
import { buildSeoMetadata } from "@/app/lib/seo-metadata"
import { opensAction, safeInternalHref } from "@/app/lib/safe-links"
import { SwapPageClient } from "./swap-page-client"
import { PageTransition } from "@/app/components/page-transition"
import { FreshOnEachVisit } from "@/app/components/action-page/fresh-on-each-visit"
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

/** Where Close goes. From outside, never onto an action: it would then open from inside the app. */
function safeReturnHref(value: string | undefined, fromApp: boolean) {
  const href = safeInternalHref(value) ?? "/"
  return !fromApp && opensAction(href) ? "/" : href
}

export default async function SwapPage({ searchParams }: SwapPageProps) {
  // Render per request (see `instant` in app/layout.tsx).
  await connection()
  const query = await searchParams
  // Swap itself is a page anyone may open; one with its tokens chosen is an action, which only the app opens.
  const fromApp = openedFromApp(await headers())
  if ((query.from || query.to) && !fromApp) return <ActionLinkGate />
  return (
    <PageTransition>
      <main className="min-h-[calc(100dvh-4rem)] lg:min-h-[calc(100dvh-104px)]">
        <RememberActionLink />
        <FreshOnEachVisit query={`${readParam(query.from) ?? ""}:${readParam(query.to) ?? ""}:${readParam(query.return) ?? ""}`}>
          <SwapPageClient
            initialFrom={readParam(query.from)}
            initialTo={readParam(query.to)}
            returnHref={safeReturnHref(readParam(query.return), fromApp)}
          />
        </FreshOnEachVisit>
      </main>
    </PageTransition>
  )
}
