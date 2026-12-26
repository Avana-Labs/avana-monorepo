import {
  marketAddressEntries,
  marketAddressVersion,
  marketIdAt,
  type AddressNetwork,
  type MarketAddressKind,
} from "@/app/lib/market-address/book"
import type { ActionKind, ActionProduct } from "./contracts"
import { ACTION_PAGE, ACTION_WORDS, readActionAddress, type ActionAddress } from "./action-words"

/**
 * Pool names in action addresses. A pool is named by its market page's last part: the token on Earn
 * (`usdc`), the pair on Borrow and Loop (`gho-usdc`, `usdc-usdt-0.01`), a borrowable token (`gho`) when the link names
 * a token and no pool. Where two pools on one network share that name (one pair on two Spokes), the one on the newest
 * Uniswap version keeps it (`gho-usdc`) and each other adds its Spoke: the Uniswap version alone when that tells them
 * apart (`gho-usdc-v2`), else the Spoke's short name (`gho-v2-volatile`); two loops of one pool add the token they
 * borrow. The name with its own version (`gho-usdc-v4`) still opens the pool that keeps the plain one. Every band of
 * one pool shares its page, so it shares its name too; a link to a band other than the one its page opens on gets an
 * ordinal, as a second position does.
 */

type Named = { kind: MarketAddressKind; network: AddressNetwork; base: string; spoke: string | null; debt: string | null; path: string }

const PRODUCT_OF_KIND: Readonly<Record<MarketAddressKind, ActionProduct>> = { earn: "lend", asset: "borrow", pool: "borrow", loop: "loop" }

function named(kind: MarketAddressKind, path: string): Named | null {
  const [pathname, search = ""] = path.split("?")
  const parts = pathname!.split("/").slice(1)
  const network = parts[1]
  if (network !== "sandbox" && network !== "sepolia") return null
  const debt = new URLSearchParams(search).get("borrow")
  if (kind === "earn" && parts.length === 3) return { kind, network, base: parts[2]!, spoke: null, debt: null, path }
  if ((kind === "pool" || kind === "asset") && parts.length === 5) return { kind, network, base: parts[4]!, spoke: parts[3]!, debt: null, path }
  if (kind === "loop" && parts.length === 4) return { kind, network, base: parts[3]!, spoke: parts[2]!, debt, path }
  return null
}

const spokeName = (spoke: string | null) => (spoke ?? "").replace(/^uniswap-/, "")

/** The part each address of one name adds, the first no other address of that name could add: its Spoke's version, the Spoke's short name, the token a loop borrows, or both. */
function distinguishers(group: readonly Named[]): string[] {
  if (group.length === 1) return [""]
  const choices = group.map((entry) => {
    const spoke = spokeName(entry.spoke)
    return [spoke.split("-")[0] ?? "", spoke, entry.debt ?? "", entry.debt ? `${spoke}-${entry.debt}` : ""].filter(Boolean)
  })
  return choices.map((own, index) => {
    const others = new Set(choices.flatMap((choice, at) => (at === index ? [] : choice)))
    return own.find((choice) => !others.has(choice)) ?? own.at(-1) ?? ""
  })
}

const uniswapVersion = (entry: Named) => Number(/^v(\d+)-/.exec(spokeName(entry.spoke))?.[1] ?? 0)

/** The member of a name's group that keeps the plain name: the only one on the newest Uniswap version, or none. */
function plainOwner(group: readonly Named[]): number {
  if (group.length < 2 || group.some((entry) => entry.debt)) return -1
  const versions = group.map(uniswapVersion)
  const newest = Math.max(...versions)
  return newest > 0 && versions.filter((version) => version === newest).length === 1 ? versions.indexOf(newest) : -1
}

type SlugBook = {
  /** `<kind>:<id>` → its name. */
  slugOf: Map<string, string>
  /** `<product>:<network>:<name>` → the address it names. */
  atSlug: Map<string, { kind: MarketAddressKind; path: string; ids: string[] }>
  /** `<kind>:<id>` → how many bands its pool has. */
  bandsOf: Map<string, number>
}

let built: { version: number; book: SlugBook } | null = null

function slugBook(): SlugBook {
  const version = marketAddressVersion()
  if (built?.version === version) return built.book
  const idsAt = new Map<string, { entry: Named; ids: string[] }>()
  for (const { kind, id, path } of marketAddressEntries()) {
    const entry = named(kind, path.toLowerCase())
    if (!entry) continue
    const key = `${kind}:${entry.path}`
    const held = idsAt.get(key)
    if (held) held.ids.push(id)
    else idsAt.set(key, { entry, ids: [id] })
  }
  const groups = new Map<string, { entry: Named; ids: string[] }[]>()
  for (const held of idsAt.values()) {
    const key = `${PRODUCT_OF_KIND[held.entry.kind]}:${held.entry.network}:${held.entry.base}`
    groups.set(key, [...(groups.get(key) ?? []), held])
  }
  const book: SlugBook = { slugOf: new Map(), atSlug: new Map(), bandsOf: new Map() }
  for (const { entry, ids } of idsAt.values()) for (const id of ids) book.bandsOf.set(`${entry.kind}:${id}`, ids.length)
  const aliases: [string, { kind: MarketAddressKind; path: string; ids: string[] }][] = []
  for (const [key, members] of groups) {
    members.sort((a, b) => (a.entry.path < b.entry.path ? -1 : a.entry.path > b.entry.path ? 1 : 0))
    const entries = members.map((member) => member.entry)
    const parts = distinguishers(entries)
    const plain = plainOwner(entries)
    const scope = key.slice(0, key.lastIndexOf(":") + 1)
    members.forEach((member, index) => {
      const target = { kind: member.entry.kind, path: member.entry.path, ids: member.ids }
      const base = [member.entry.base, index === plain ? "" : parts[index]].filter(Boolean).join("-")
      let slug = base
      for (let n = 2; book.atSlug.has(`${scope}${slug}`); n += 1) slug = `${base}-${n}`
      book.atSlug.set(`${scope}${slug}`, target)
      for (const id of member.ids) book.slugOf.set(`${member.entry.kind}:${id}`, slug)
      if (index === plain) aliases.push([`${scope}${member.entry.base}-${parts[index]}`, target])
    })
  }
  // After every name: an alias never takes a name a pool has.
  for (const [key, target] of aliases) if (!book.atSlug.has(key)) book.atSlug.set(key, target)
  built = { version, book }
  return book
}

/** A market's name in action addresses, or null while the book does not know it. */
export function actionSlugOf(kind: MarketAddressKind, id: string): string | null {
  return slugBook().slugOf.get(`${kind}:${id.toLowerCase()}`) ?? null
}

export type ActionSlugTarget = {
  kind: MarketAddressKind
  /** The market the pool's page opens on (`marketIdAt`). */
  id: string
  /** Every market of the pool: its bands. */
  ids: string[]
  path: string
}

/** The pool a name names on a network, or null. */
export function actionSlugTarget(product: ActionProduct, network: AddressNetwork, slug: string): ActionSlugTarget | null {
  const held = slugBook().atSlug.get(`${product}:${network}:${slug.toLowerCase()}`)
  if (!held) return null
  return { kind: held.kind, path: held.path, ids: held.ids, id: marketIdAt(held.kind, held.path) ?? held.ids[0]! }
}

/** The borrowable token `symbol` of the Spoke a pool's page sits on, or null. */
export function assetInPoolSpoke(poolPath: string, symbol: string): string | null {
  const parts = poolPath.split("/")
  if (parts.length !== 6) return null
  return marketIdAt("asset", `/borrow/${parts[2]}/borrowable/${parts[4]}/${symbol.toLowerCase()}`)
}

// ---------------------------------------------------------------------------------------------------------------
// What a link knows and its address does not say: the position, the debt, the band and the page it was opened from.

/** What an action link carries besides its address. */
export type ActionLinkState = Partial<Record<"market" | "asset" | "position" | "debt" | "return", string>>

const HIDDEN = ["market", "asset", "position", "debt", "return"] as const
/** Read from the query of a link written before addresses were readable. */
const SHOWN = ["amount", "leverage"] as const

const held = new Map<string, ActionLinkState>()
/** `<address without ordinal>` → the positions, debts or bands holding it and its ordinals, in the order they were met. */
const holders = new Map<string, string[]>()

const STORE_KEY = "avana.action-links"
const STORE_SIZE = 30

/** The network and wallet the links are written for: another wallet's or network's link never opens here. */
let scope: string | null = null

/** The network and wallet links are written for now (`<network mode>:<wallet>`). A change forgets the links written before it. */
export function setActionLinkScope(next: string | null) {
  if (typeof window === "undefined" || next === scope) return
  if (scope !== null) {
    held.clear()
    holders.clear()
  }
  scope = next
}

/** The network and wallet links are written for now. */
export function actionLinkScope(): string | null {
  return scope
}

type Kept = { scope: string | null; state: ActionLinkState }

/** The key a link is held under: its path and its query, query keys in order. */
export function actionLinkKey(href: string): string {
  const url = new URL(href, "https://avana.local")
  const query = [...url.searchParams].filter(([key]) => !key.startsWith("__")).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  const search = new URLSearchParams(query).toString()
  return `${url.pathname.replace(/\/$/, "").toLowerCase()}${search ? `?${search}` : ""}`
}

function stored(): Record<string, Kept> {
  try {
    const value: unknown = JSON.parse(window.sessionStorage.getItem(STORE_KEY) ?? "{}")
    return value && typeof value === "object" ? (value as Record<string, Kept>) : {}
  } catch {
    return {}
  }
}

/** Keeps an opened action's link in this tab, with the network and wallet it was opened for, so a reload opens the same position. */
export function keepActionLinkState(href: string, state: ActionLinkState) {
  if (typeof window === "undefined") return
  try {
    const key = actionLinkKey(href)
    const next = Object.entries(stored()).filter(([entry]) => entry !== key)
    next.push([key, { scope, state }])
    window.sessionStorage.setItem(STORE_KEY, JSON.stringify(Object.fromEntries(next.slice(-STORE_SIZE))))
  } catch {
    // Storage blocked: a reload opens the pool's own position instead.
  }
}

/** What the link at `href` carries: from the link written in this tab, else from the action opened at it before a reload on this network and wallet. */
export function actionLinkState(href: string): ActionLinkState | null {
  const key = actionLinkKey(href)
  const inMemory = held.get(key)
  if (inMemory) return inMemory
  if (typeof window === "undefined") return null
  const kept = stored()[key]
  if (!kept || typeof kept !== "object" || kept.scope !== scope || !kept.state || typeof kept.state !== "object") return null
  return kept.state
}

function hold(key: string, state: ActionLinkState) {
  const before = held.get(key)
  const identity = state.position ?? state.debt
  // A link to the pool alone never takes the place of one to a position on it: the position opens either way.
  if (!identity && before && (before.position || before.debt) && state.market && state.market === before.market) {
    held.set(key, { ...before, ...state, position: before.position, debt: before.debt })
    return
  }
  held.set(key, state)
}

function wordOf(product: ActionProduct, kind: ActionKind, state: ActionLinkState): string {
  const wanted = product === "borrow" && kind === "pledge" ? "supply" : kind
  if (product === "loop" && wanted === "loop") return state.position ? "increase" : "open"
  const words = ACTION_WORDS[product]
  const word = Object.keys(words).find((key) => words[key] === wanted)
  if (!word) throw new Error(`Unknown action ${product}/${kind}`)
  return word
}

/** The band a link names on a pool with more than one: two links to two bands of one pool are two addresses. */
function bandOf(product: ActionProduct, market: string | undefined): string | undefined {
  const kind: MarketAddressKind | null = product === "borrow" ? "pool" : product === "loop" ? "loop" : null
  if (!kind || !market) return undefined
  const id = market.toLowerCase()
  return (slugBook().bandsOf.get(`${kind}:${id}`) ?? 1) > 1 ? `band:${id}` : undefined
}

function slugOfLink(product: ActionProduct, state: ActionLinkState): string | null {
  if (product === "lend") return (state.market && actionSlugOf("earn", state.market)) || (state.asset && actionSlugOf("earn", state.asset)) || null
  if (product === "loop") return state.market ? actionSlugOf("loop", state.market) : null
  if (product === "borrow") return (state.market && actionSlugOf("pool", state.market)) || (!state.market && state.asset && actionSlugOf("asset", state.asset)) || null
  return null
}

/**
 * An action's readable address for a link with these params (`market`, `asset`, `position`, `debt`, `return`,
 * `amount`, `leverage`). The ids stay out of the address: the link keeps them in this tab for the page it opens.
 */
export function readableActionPath(product: ActionProduct, kind: ActionKind, params: Record<string, string> = {}): string {
  const state: ActionLinkState = {}
  const shown = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (!value) continue
    if ((HIDDEN as readonly string[]).includes(key)) state[key as keyof ActionLinkState] = value
    else shown.set(key, value)
  }
  const slug = slugOfLink(product, state)
  // An id the book does not know stays as it was asked for (an answer's `asset=usdc`, a market listed since the page
  // loaded): the page reads it as before, and the address needs no ordinal, which only a named pool's routes serve.
  if (state.asset && !slug && !state.market && product !== "rewards") shown.set("asset", state.asset)
  if (state.market && !slug && product !== "rewards") shown.set("market", state.market)
  const base = [`/${ACTION_PAGE[product]}`, slug, wordOf(product, kind, state)].filter(Boolean).join("/")
  const search = shown.size ? `?${shown.toString()}` : ""
  if (typeof window === "undefined" || Object.keys(state).length === 0) return `${base}${search}`
  const identity = slug ? (state.position ?? state.debt ?? bandOf(product, state.market)) : undefined
  let path = base
  if (identity) {
    const claimed = holders.get(base) ?? []
    if (!claimed.includes(identity)) holders.set(base, [...claimed, identity])
    const ordinal = (holders.get(base) ?? []).indexOf(identity) + 1
    if (ordinal > 1) path = `${base}/${ordinal}`
  }
  hold(actionLinkKey(`${path}${search}`), state)
  return `${path}${search}`
}

/** A link written before addresses were readable (`/actions/repay?market=…&debt=…&return=…`), as today's. */
export function readableOldActionHref(product: ActionProduct, kind: ActionKind, query: URLSearchParams): string {
  const params: Record<string, string> = {}
  for (const [key, value] of query) if ((HIDDEN as readonly string[]).includes(key) || (SHOWN as readonly string[]).includes(key)) params[key] = value
  return readableActionPath(product, kind, params)
}

export type ResolvedActionLink = ActionAddress & { query: URLSearchParams }

/**
 * The params an action address opens with, the way the action pages read them (`market`, `asset`, `position`, `debt`,
 * `return`, `amount`, `leverage`): what its link carries, else its pool on `network`.
 */
export function resolveActionLink(href: string, network: AddressNetwork | null): ResolvedActionLink | null {
  const address = readActionAddress(href)
  if (!address) return null
  const url = new URL(href, "https://avana.local")
  const query = new URLSearchParams()
  for (const key of SHOWN) {
    const value = url.searchParams.get(key)
    if (value) query.set(key, value)
  }
  const state = actionLinkState(href)
  if (state) {
    for (const [key, value] of Object.entries(state)) if (value) query.set(key, value)
    return { ...address, query }
  }
  const asked = url.searchParams.get("asset")
  if (asked) query.set("asset", asked)
  const market = url.searchParams.get("market")
  if (market && !address.slug) query.set("market", market)
  // An ordinal names one of the wallet's positions this tab linked to: without that link, the page asks which.
  if (address.ordinal) return { ...address, query }
  const target = address.slug && network ? actionSlugTarget(address.product, network, address.slug) : null
  if (target?.kind === "asset") query.set("asset", target.id)
  else if (target) query.set("market", target.id)
  if (target?.kind === "pool" && asked) query.set("asset", assetInPoolSpoke(target.path, asked) ?? asked)
  return { ...address, query }
}

/** For tests: forgets the links written so far. */
export function resetActionLinksForTests() {
  held.clear()
  holders.clear()
  built = null
  scope = null
}
