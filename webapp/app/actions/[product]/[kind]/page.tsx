import { connection } from "next/server"
import { ActionPageClient } from "@/app/components/action-page/action-page-client"
import type { ActionKind, ActionProduct } from "@/app/lib/action-system/contracts"
import { isValidAction, normalizeActionKind, resolveActionCloseHref } from "@/app/lib/action-system/contracts"
import { buildSeoMetadata } from "@/app/lib/seo-metadata"
import { localizedTitle } from "@/app/lib/i18n/server-title"
import type { Metadata } from "next"
import { notFound, redirect } from "next/navigation"
import { fetchCollateralMarketDocs } from "@/app/lib/detail-page/collateral-bands-server"
import { frozenMarketRedirect, frozenRefuses } from "@/app/lib/borrow-system/frozen-bands"
import { PageTransition } from "@/app/components/page-transition"

type PageProps = {
  params: Promise<{ product: ActionProduct; kind: ActionKind }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

function readParam(value: string | string[] | undefined) {
  return typeof value === "string" ? value : undefined
}

const ACTION_TITLES: Record<ActionProduct, Partial<Record<ActionKind, string>>> = {
  borrow: {
    borrow: "Borrow",
    repay: "Repay",
    supply: "Pledge collateral",
    remove: "Remove collateral",
    // Every fee claim reads "Collect fees" (empty-states spec, decision 10); only the route keeps "claim".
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
  const { product, kind } = await params
  if (!isValidAction(product, kind)) {
    // Invalid routes 404 in the page; keep the tab title static instead of echoing
    // the raw URL segments (the old `${product} ${kind}` fallback).
    return buildSeoMetadata({
      title: "Action unavailable",
      description: "This action is not available on Avana.",
      path: `/actions/${product}/${kind}`,
    })
  }
  const title = ACTION_TITLES[product]?.[normalizeActionKind(product, kind)] ?? "Action"
  return buildSeoMetadata({
    // The tab in the viewer's language ("Einzahlung | Avana"); the description stays English for search engines.
    title: await localizedTitle(title),
    description: `Complete your ${title.toLowerCase()} transaction on Avana.`,
    path: `/actions/${product}/${kind}`,
  })
}

export default async function ActionPage({ params, searchParams }: PageProps) {
  // Render per request (see `instant` in app/layout.tsx).
  await connection()
  const { product, kind } = await params
  // Unknown product/kind is a real 404, not a soft 200 with an <ActionNotFound> body.
  if (!isValidAction(product, kind)) {
    notFound()
  }
  const query = await searchParams
  // A link to a new pledge or loop on a frozen old band (Sepolia, 22 Dec) opens on its pool's active band, as the band's
  // detail page moves to the active one. Read only for the actions a frozen market refuses.
  const market = readParam(query.market)
  if (market && frozenRefuses(product, normalizeActionKind(product, kind))) {
    const moved = frozenMarketRedirect(product, normalizeActionKind(product, kind), market, await fetchCollateralMarketDocs())
    if (moved) {
      const next = new URLSearchParams()
      for (const [key, value] of Object.entries(query)) if (typeof value === "string") next.set(key, key === "market" ? moved : value)
      redirect(`/actions/${product}/${kind}?${next.toString()}`)
    }
  }

  return (
    <PageTransition>
      {/* The page's main landmark, as on every other page. */}
      <main>
        <ActionPageClient
          product={product}
          kind={kind}
          closeHref={resolveActionCloseHref(product, readParam(query.return))}
          initialAssetId={readParam(query.asset)}
          initialMarketId={readParam(query.market)}
          initialAmount={readParam(query.amount)}
          initialPositionId={readParam(query.position)}
          initialDebtId={readParam(query.debt)}
          initialLeverage={readParam(query.leverage)}
        />
      </main>
    </PageTransition>
  )
}
