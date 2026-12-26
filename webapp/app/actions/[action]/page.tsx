import { connection } from "next/server"
import { headers } from "next/headers"
import { ActionLinkGate, RememberActionLink } from "@/app/components/action-page/action-link-gate"
import { OldActionLinkRedirect, ReadableActionPage } from "@/app/components/action-page/readable-action-page"
import { FreshOnEachVisit } from "@/app/components/action-page/fresh-on-each-visit"
import type { ActionKind, ActionProduct, ActionRef } from "@/app/lib/action-system/contracts"
import { actionOfWord, actionPagePath } from "@/app/lib/action-system/contracts"
import { actionOfPageWord } from "@/app/lib/action-system/action-words"
import { actionBandAt, actionSlugTarget, assetInPoolSpoke } from "@/app/lib/action-system/action-links"
import { openedFromApp } from "@/app/lib/action-system/opened-from-app"
import { buildSeoMetadata } from "@/app/lib/seo-metadata"
import { localizedTitle } from "@/app/lib/i18n/server-title"
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { fetchCollateralMarketDocs } from "@/app/lib/detail-page/collateral-bands-server"
import { frozenMarketRedirect, frozenRefuses } from "@/app/lib/borrow-system/frozen-bands"
import { addressNetworkOfMode } from "@/app/lib/market-address/book"
import { readChainAddressesNow } from "@/app/lib/market-address/server"
import { readNetworkMode } from "@/app/lib/network-mode/server"
import { PageTransition } from "@/app/components/page-transition"

type Query = Record<string, string | string[] | undefined>

type PageProps = {
  params: Promise<{ action: string }>
  searchParams: Promise<Query>
}

function readParam(value: string | string[] | undefined) {
  return typeof value === "string" ? value : undefined
}

function queryKey(query: Query): string {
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

/** The action a request names: a readable address as next.config.mjs serves it (`__page`), else an old /actions/<word> one. */
function actionOf(word: string, query: Query): (ActionRef & { readable: boolean }) | null {
  const page = readParam(query.__page)
  const action = page ? actionOfPageWord(page, word.toLowerCase()) : actionOfWord(word)
  return action && { ...action, readable: Boolean(page) }
}

/** The address the visitor sees, as the page's links write it: page, pool, word, ordinal, then the query it shows. */
function readableHref(word: string, query: Query): string {
  const shown = new URLSearchParams(
    Object.entries(query).flatMap(([key, value]) => (typeof value === "string" && !key.startsWith("__") ? [[key, value]] : [])),
  )
  const path = [readParam(query.__page), readParam(query.__slug)?.toLowerCase(), word.toLowerCase(), readParam(query.__n)].filter(Boolean).join("/")
  return `/${path}${shown.size ? `?${shown.toString()}` : ""}`
}

/** The pool or asset a readable address names on this network, or null when the network does not list it. */
async function slugTargetOf(product: ActionProduct, slug: string) {
  const network = addressNetworkOfMode(await readNetworkMode()) ?? "sepolia"
  const target = actionSlugTarget(product, network, slug)
  if (target || network !== "sepolia") return target
  await readChainAddressesNow()
  return actionSlugTarget(product, network, slug)
}

export async function generateMetadata({ params, searchParams }: PageProps): Promise<Metadata> {
  await connection()
  const { action: word } = await params
  const query = await searchParams
  const action = actionOf(word, query)
  if (!action) {
    return buildSeoMetadata({
      title: "Action unavailable",
      description: "This action is not available on Avana.",
      path: `/actions/${word}`,
    })
  }
  const title = ACTION_TITLES[action.product]?.[action.kind] ?? "Action"
  // A reload is not same-origin either: the tab keeps the action's title while the gate checks it, and names a refused link itself.
  if (!openedFromApp(await headers())) return { title: await localizedTitle(title), robots: { index: false } }
  // A pool this network does not list opens the not-found page, under its title.
  const slug = readParam(query.__slug)?.toLowerCase()
  if (action.readable && slug && !(await slugTargetOf(action.product, slug))) {
    return { title: await localizedTitle("Page not found"), robots: { index: false } }
  }
  return buildSeoMetadata({
    title: await localizedTitle(title),
    description: `Complete your ${title.toLowerCase()} transaction on Avana.`,
    path: actionPagePath(action.product, action.kind),
  })
}

export default async function ActionPage({ params, searchParams }: PageProps) {
  await connection()
  const { action: word } = await params
  const query = await searchParams
  const action = actionOf(word, query)
  if (!action) notFound()
  if (!openedFromApp(await headers())) return <ActionLinkGate />
  const { product, kind } = action
  const shown: Record<string, string> = {}
  for (const [key, value] of Object.entries(query)) if (typeof value === "string" && !key.startsWith("__")) shown[key] = value
  // An old link opens today's address, the ids it names kept in this tab for the page.
  if (!action.readable) return <OldActionLinkRedirect product={product} kind={kind} query={shown} />

  const slug = readParam(query.__slug)?.toLowerCase()
  const target = slug ? await slugTargetOf(product, slug) : null
  // A pool the network does not list is not found, as its market page is.
  if (slug && !target) notFound()

  // A new pledge or loop on a frozen old band opens on its pool's active band, as the band's page moves to the active one.
  const moves: Record<string, string> = {}
  if (target && target.kind !== "asset" && frozenRefuses(product, kind)) {
    const docs = await fetchCollateralMarketDocs()
    for (const id of target.ids) {
      const moved = frozenMarketRedirect(product, kind, id, docs)
      if (moved) moves[id] = moved
    }
  }
  const asked = readParam(query.asset)
  // An ordinal on a pool of several bands names one of them (`/borrow/gho-usdc-0.01/pledge/2`).
  const band = target ? actionBandAt(target, Number(readParam(query.__n) ?? 0)) : null
  const opens = band ?? target?.id
  // A market the book could not name rides in the query (`/borrow/pledge?market=…`).
  const marketId = target && target.kind !== "asset" && opens ? (moves[opens] ?? opens) : slug ? undefined : readParam(query.market)
  const assetId =
    target?.kind === "asset" ? target.id : asked && target?.kind === "pool" ? (assetInPoolSpoke(target.path, asked) ?? asked) : asked

  return (
    <PageTransition>
      {/* The page's main landmark, as on every other page. */}
      <main>
        <RememberActionLink />
        <FreshOnEachVisit query={queryKey(query)}>
          <ReadableActionPage
            product={product}
            kind={kind}
            href={readableHref(word, query)}
            moves={moves}
            bandNamed={Boolean(band)}
            initialMarketId={marketId}
            initialAssetId={assetId}
            initialAmount={readAmount(query.amount)}
            initialLeverage={readParam(query.leverage)}
          />
        </FreshOnEachVisit>
      </main>
    </PageTransition>
  )
}
