import { connection } from "next/server"
import { headers } from "next/headers"
import { ActionLinkGate, RememberActionLink } from "@/app/components/action-page/action-link-gate"
import { ActionPageClient } from "@/app/components/action-page/action-page-client"
import { FreshOnEachVisit } from "@/app/components/action-page/fresh-on-each-visit"
import type { ActionKind, ActionProduct } from "@/app/lib/action-system/contracts"
import { actionOfWord, actionPagePath, resolveActionCloseHref } from "@/app/lib/action-system/contracts"
import { openedFromApp } from "@/app/lib/action-system/opened-from-app"
import { buildSeoMetadata } from "@/app/lib/seo-metadata"
import { localizedTitle } from "@/app/lib/i18n/server-title"
import type { Metadata } from "next"
import { notFound, redirect } from "next/navigation"
import { fetchCollateralMarketDocs } from "@/app/lib/detail-page/collateral-bands-server"
import { frozenMarketRedirect, frozenRefuses } from "@/app/lib/borrow-system/frozen-bands"
import { PageTransition } from "@/app/components/page-transition"

type PageProps = {
  params: Promise<{ action: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

function readParam(value: string | string[] | undefined) {
  return typeof value === "string" ? value : undefined
}

/** The address query as one string, for telling one link's visit from the next. */
function queryKey(query: Record<string, string | string[] | undefined>): string {
  return new URLSearchParams(
    Object.entries(query).flatMap(([key, value]) => (Array.isArray(value) ? value.map((v) => [key, v]) : value === undefined ? [] : [[key, value]])),
  ).toString()
}

/** A link's amount, when it is one the field could hold: digits with at most 18 decimals ("?amount=-5" opened on "-5"). */
function readAmount(value: string | string[] | undefined) {
  const amount = readParam(value)?.trim()
  if (!amount || !/^\d{1,30}(\.\d*)?$|^\.\d+$/.test(amount)) return undefined
  const [whole, fraction] = amount.split(".")
  return fraction === undefined ? whole : `${whole || "0"}.${fraction.slice(0, 18)}`
}

const ACTION_TITLES: Record<ActionProduct, Partial<Record<ActionKind, string>>> = {
  borrow: {
    borrow: "Borrow",
    repay: "Repay",
    supply: "Pledge collateral",
    remove: "Remove collateral",
    // Every fee claim reads "Collect fees" (empty-states spec, decision 10); only the internal kind is "claim".
    claim: "Collect fees",
  },
  lend: {
    deposit: "Deposit",
    withdraw: "Withdraw",
  },
  loop: {
    loop: "Loop",
    deleverage: "Deleverage loop",
    close: "Close loop",
  },
  rewards: {
    claim: "Redeem AVA",
  },
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  // Render per request (see `instant` in app/layout.tsx).
  await connection()
  const { action: word } = await params
  const action = actionOfWord(word)
  if (!action) {
    // Invalid routes 404 in the page; keep the tab title static instead of echoing the raw URL segment.
    return buildSeoMetadata({
      title: "Action unavailable",
      description: "This action is not available on Avana.",
      path: `/actions/${word}`,
    })
  }
  if (!openedFromApp(await headers())) return { title: await localizedTitle("Page not found"), robots: { index: false } }
  const title = ACTION_TITLES[action.product]?.[action.kind] ?? "Action"
  return buildSeoMetadata({
    // The tab in the viewer's language ("Einzahlung | Avana"); the description stays English for search engines.
    title: await localizedTitle(title),
    description: `Complete your ${title.toLowerCase()} transaction on Avana.`,
    path: actionPagePath(action.product, action.kind),
  })
}

export default async function ActionPage({ params, searchParams }: PageProps) {
  // Render per request (see `instant` in app/layout.tsx).
  await connection()
  const action = actionOfWord((await params).action)
  // An unknown action is a real 404, not a soft 200 with an <ActionNotFound> body.
  if (!action) notFound()
  // Only the app opens an action: a link from anywhere else is not found.
  if (!openedFromApp(await headers())) return <ActionLinkGate />
  const { product, kind } = action
  const query = await searchParams
  // A link to a new pledge or loop on a frozen old band opens on its pool's active band, as the band's
  // detail page moves to the active one. Read only for the actions a frozen market refuses.
  const market = readParam(query.market)
  if (market && frozenRefuses(product, kind)) {
    const moved = frozenMarketRedirect(product, kind, market, await fetchCollateralMarketDocs())
    if (moved) {
      const next: Record<string, string> = {}
      for (const [key, value] of Object.entries(query)) if (typeof value === "string") next[key] = key === "market" ? moved : value
      redirect(actionPagePath(product, kind, next))
    }
  }

  return (
    <PageTransition>
      {/* The page's main landmark, as on every other page. */}
      <main>
        <RememberActionLink />
        <FreshOnEachVisit query={queryKey(query)}>
          <ActionPageClient
            product={product}
            kind={kind}
            closeHref={resolveActionCloseHref(product, readParam(query.return))}
            initialAssetId={readParam(query.asset)}
            initialMarketId={readParam(query.market)}
            initialAmount={readAmount(query.amount)}
            initialPositionId={readParam(query.position)}
            initialDebtId={readParam(query.debt)}
            initialLeverage={readParam(query.leverage)}
          />
        </FreshOnEachVisit>
      </main>
    </PageTransition>
  )
}
