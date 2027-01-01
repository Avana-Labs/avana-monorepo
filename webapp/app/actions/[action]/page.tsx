import { connection } from "next/server"
import { headers } from "next/headers"
import { ActionLinkGate, RememberActionLink } from "@/app/components/action-page/action-link-gate"
import { OldActionLinkRedirect, ReadableActionPage, ShortActionLinkRedirect } from "@/app/components/action-page/readable-action-page"
import { FreshOnEachVisit } from "@/app/components/action-page/fresh-on-each-visit"
import type { ActionKind, ActionProduct, ActionRef } from "@/app/lib/action-system/contracts"
import { actionOfWord, actionPagePath } from "@/app/lib/action-system/contracts"
import { actionOfPageWord, readActionAddress } from "@/app/lib/action-system/action-words"
import { actionBandOfRange, actionMarketPage, actionSlugTarget, assetInPoolSpoke } from "@/app/lib/action-system/action-links"
import { openedFromApp } from "@/app/lib/action-system/opened-from-app"
import { buildSeoMetadata } from "@/app/lib/seo-metadata"
import { localizedTitle, missingMarketTitle } from "@/app/lib/i18n/server-title"
import { sepoliaEarnTwin } from "@/app/lib/lend-detail/sepolia-twin"
import { NotFoundContent } from "@/app/not-found-content"
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { fetchCollateralMarketDocs } from "@/app/lib/detail-page/collateral-bands-server"
import { frozenMarketRedirect, frozenRefuses } from "@/app/lib/borrow-system/frozen-bands"
import { addressNetworkOfMode, type MarketAddressKind } from "@/app/lib/market-address/book"
import { readChainAddressesNow } from "@/app/lib/market-address/server"
import { marketOfRoute } from "@/app/lib/market-address/route-segments"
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
    loop: "Leverage",
    deleverage: "Deleverage",
    close: "Close position",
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

const MARKET_KINDS: ReadonlySet<string> = new Set(["earn", "asset", "pool", "loop"])

/** The address the visitor sees, as the page's links write it: a market page with the action in its query, or a short one. */
function readableHref(word: string, query: Query): string {
  const shown = new URLSearchParams(
    Object.entries(query).flatMap(([key, value]) => (typeof value === "string" && !key.startsWith("__") ? [[key, value]] : [])),
  )
  const search = shown.size ? `?${shown.toString()}` : ""
  const kind = readParam(query.__kind)
  if (kind && MARKET_KINDS.has(kind)) {
    const parts = [readParam(query.__a), readParam(query.__b)].filter(Boolean)
    const at = kind === "earn" ? "earn" : kind === "loop" ? "leverage" : kind === "pool" ? "borrow/{n}/collateral" : "borrow/{n}/borrowable"
    const network = readParam(query.__network) ?? ""
    const page = at.includes("{n}") ? at.replace("{n}", network) : `${at}/${network}`
    return `/${[page, ...parts].join("/").toLowerCase()}${search}`
  }
  const path = [readParam(query.__page), readParam(query.__slug)?.toLowerCase(), word.toLowerCase(), readParam(query.__n)].filter(Boolean).join("/")
  return `/${path}${search}`
}

/** The market an action's address sits on, as its market page looks it up. */
async function marketLookupOf(query: Query) {
  const kind = readParam(query.__kind) as MarketAddressKind | undefined
  if (!kind || !MARKET_KINDS.has(kind)) return undefined
  const parts = [readParam(query.__a), readParam(query.__b)].filter((part): part is string => Boolean(part))
  return { kind, parts, found: await marketOfRoute(kind, readParam(query.__network) ?? "", parts, readParam(query.borrow)) }
}

type MarketLookup = Awaited<ReturnType<typeof marketLookupOf>>

/** The market page an action's address sits on, when it is one this network lists. */
function marketPageOf(lookup: MarketLookup) {
  if (!lookup) return undefined
  return lookup.found.found ? actionMarketPage(lookup.kind, lookup.found.path) : null
}

const PRODUCT_OF_KIND: Record<MarketAddressKind, "earn" | "borrow" | "loop"> = { earn: "earn", asset: "borrow", pool: "borrow", loop: "loop" }

/** An action on the other network's market (a back step after a switch) shows what that market's page shows: the network it is on. */
async function otherNetworkPage(lookup: MarketLookup) {
  if (!lookup || lookup.found.found || !lookup.found.otherNetwork) return null
  const { kind, parts } = lookup
  const otherNetwork = lookup.found.otherNetwork
  const twin = otherNetwork === "sandbox" && kind === "earn" && parts[0] ? await sepoliaEarnTwin(parts[0]) : undefined
  return <NotFoundContent otherNetwork={otherNetwork} product={PRODUCT_OF_KIND[kind]} {...(twin ? { twin } : {})} />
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
  const lookup = action.readable ? await marketLookupOf(query) : undefined
  // Another network's market is named as its page names it.
  if (marketPageOf(lookup) === null && lookup?.found.found === false && lookup.found.otherNetwork)
    return { title: await missingMarketTitle(lookup.found), robots: { index: false } }
  const missing = action.readable && ((slug && !(await slugTargetOf(action.product, slug))) || marketPageOf(lookup) === null)
  if (missing) return { title: await localizedTitle("Page not found"), robots: { index: false } }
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

  const href = readableHref(word, query)
  const slug = readParam(query.__slug)?.toLowerCase()
  // An older short address (/borrow/gho-usdc-0.01/repay/3) opens today's in its place, for a pool this network lists.
  if (slug) {
    if (!(await slugTargetOf(product, slug))) notFound()
    return <ShortActionLinkRedirect href={href} />
  }
  const lookup = await marketLookupOf(query)
  const target = marketPageOf(lookup)
  const address = readActionAddress(href)
  if (target === null) {
    const other = await otherNetworkPage(lookup)
    if (other) return other
  }
  // A market page the network does not list is not found, as the page itself is; so is a band or position no address writes.
  if (target === null || !address) notFound()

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
  // A range names one of the pool's bands (`?action=pledge&range=custom`); none, the band its page opens on.
  const band = target && address.range ? actionBandOfRange(target, address.range) : null
  const opens = address.range ? band : target?.id
  // A market no address names rides in the query (`/borrow/pledge?market=…`).
  const marketId = target ? (target.kind !== "asset" && opens ? (moves[opens] ?? opens) : undefined) : readParam(query.market)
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
            href={href}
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
