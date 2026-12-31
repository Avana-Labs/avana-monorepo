import {
  marketAddressEntries,
  marketAddressVersion,
  marketIdAt,
  type AddressNetwork,
  type MarketAddressKind,
} from "@/app/lib/market-address/book"
import { replaceAddress } from "@/app/lib/navigation/replace-address"
import type { ActionKind, ActionProduct } from "./contracts"
import { ACTION_PAGE, ACTION_WORDS, readActionAddress, type ActionAddress } from "./action-words"
import { rememberOpenedAction } from "./opened-from-app"

/**
 * An action's address is its market's page with the action in the query (action-words.ts). Every band of one pool
 * shares that page; a band other than the one the page opens on adds its `range` word: `full` or `custom` where the
 * pool has one band of that kind, else the band's price range (`custom-0.99-1.01`). A second position or debt on one
 * band adds `position=2`, the same in every tab that linked it.
 *
 * Older short addresses named a pool by its market page's last part (`/borrow/gho-usdc-0.01/pledge/3`): the token on
 * Earn, the pair on Borrow and Loop, a borrowable token; where two pools on one network share that name, the one on the
 * newest Uniswap version keeps it and each other adds its Spoke's version or short name, two loops of one pool the
 * token they borrow. Their ordinal named a band (the page's first band, then the others in id order) or a position
 * after the bands'. Those names are kept here so such a link still opens today's address.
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

/** A market page and its bands: the one it opens on first, then the others in id order. */
type MarketPage = {
  kind: MarketAddressKind
  path: string
  ids: string[]
  /** Band id → its range word; none on a page of one band. */
  rangeOf: Map<string, string>
  /** Range word → band id. */
  atRange: Map<string, string>
}

type SlugBook = {
  /** `<kind>:<path>` → the page. */
  pages: Map<string, MarketPage>
  /** `<kind>:<id>` → its page's key. */
  pageOf: Map<string, string>
  /** `<kind>:<id>` → its name. */
  slugOf: Map<string, string>
  /** `<product>:<network>:<name>` → the address it names. */
  atSlug: Map<string, { kind: MarketAddressKind; path: string; ids: string[] }>
}

const byId = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true })

let built: { version: number; book: SlugBook } | null = null

/** Each band's range word on a page of several: its kind alone where the page has one band of that kind, else its own name. */
function rangeWords(ids: readonly string[], labelOf: (id: string) => string | undefined): Map<string, string> {
  const words = new Map<string, string>()
  if (ids.length < 2) return words
  const labels = ids.map((id) => labelOf(id) ?? "band")
  const kinds = labels.map((label) => label.split("-")[0]!)
  const taken = new Set<string>()
  ids.forEach((id, index) => {
    const base = kinds.filter((kind) => kind === kinds[index]).length === 1 ? kinds[index]! : labels[index]!
    let word = base
    for (let n = 2; taken.has(word); n += 1) word = `${base}-${n}`
    taken.add(word)
    words.set(id, word)
  })
  return words
}

function slugBook(): SlugBook {
  const version = marketAddressVersion()
  if (built?.version === version) return built.book
  const idsAt = new Map<string, { entry: Named; ids: string[] }>()
  const labels = new Map<string, string>()
  for (const { kind, id, path, range } of marketAddressEntries()) {
    if (range) labels.set(`${kind}:${id}`, range)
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
  const book: SlugBook = { pages: new Map(), pageOf: new Map(), slugOf: new Map(), atSlug: new Map() }
  for (const [key, held] of idsAt) {
    // The band the page opens on first, then the others in id order: the same order in every tab.
    const { kind, path } = held.entry
    const opens = marketIdAt(kind, path)
    held.ids.sort((a, b) => (a === opens ? -1 : b === opens ? 1 : byId(a, b)))
    const rangeOf = rangeWords(held.ids, (id) => labels.get(`${kind}:${id}`))
    book.pages.set(key, { kind, path, ids: held.ids, rangeOf, atRange: new Map([...rangeOf].map(([id, word]) => [word, id])) })
    for (const id of held.ids) book.pageOf.set(`${kind}:${id}`, key)
  }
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
  /** Every market of the pool: its bands, in their ordinals' order. */
  ids: string[]
  path: string
}

/** The pool a name names on a network, or null. */
export function actionSlugTarget(product: ActionProduct, network: AddressNetwork, slug: string): ActionSlugTarget | null {
  const held = slugBook().atSlug.get(`${product}:${network}:${slug.toLowerCase()}`)
  if (!held) return null
  return { kind: held.kind, path: held.path, ids: held.ids, id: marketIdAt(held.kind, held.path) ?? held.ids[0]! }
}

/** The market page at `path` (as the book holds it, a Loop page's `?borrow=` included) with its bands, or null. */
export function actionMarketPage(kind: MarketAddressKind, path: string): ActionSlugTarget | null {
  const page = slugBook().pages.get(`${kind}:${path.toLowerCase()}`)
  if (!page) return null
  return { kind, path: page.path, ids: page.ids, id: marketIdAt(kind, page.path) ?? page.ids[0]! }
}

/** The band a range word names on a page's pool, or null. */
export function actionBandOfRange(target: Pick<ActionSlugTarget, "kind" | "path">, range: string | null | undefined): string | null {
  if (!range) return null
  return slugBook().pages.get(`${target.kind}:${target.path.toLowerCase()}`)?.atRange.get(range.toLowerCase()) ?? null
}

/** A band's range word, or null for a page of one band. */
export function actionRangeOf(kind: MarketAddressKind, id: string): string | null {
  const book = slugBook()
  const key = book.pageOf.get(`${kind}:${id.toLowerCase()}`)
  return (key && book.pages.get(key)?.rangeOf.get(id.toLowerCase())) || null
}

/** The band an older address's ordinal names on a pool with more than one, or null (an ordinal past the bands names a position). */
export function actionBandAt(target: Pick<ActionSlugTarget, "kind" | "ids">, ordinal: number | null | undefined): string | null {
  if (!ordinal || target.kind === "asset" || target.ids.length < 2 || ordinal > target.ids.length) return null
  return target.ids[ordinal - 1] ?? null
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

type Held = {
  states: Map<string, ActionLinkState>
  /** `<market page>|<word>|<range>` → the positions or debts linked there, in the order they were met. */
  holders: Map<string, string[]>
}
/** The links written in this tab, by the network and wallet they were written for. */
const heldByScope = new Map<string, Held>()

function heldIn(at: string | null): Held {
  const key = at ?? ""
  let entry = heldByScope.get(key)
  if (!entry) heldByScope.set(key, (entry = { states: new Map(), holders: new Map() }))
  return entry
}

const networkOfScope = (at: string) => at.slice(0, at.lastIndexOf(":") + 1)

const STORE_KEY = "avana.action-links"
const STORE_SIZE = 30

/** The network and wallet the links are written for: another wallet's or network's link never opens here. */
let scope: string | null = null

const scopeListeners = new Set<() => void>()

/**
 * The network and wallet links are written for now (`<network mode>:<wallet>`). Each keeps its own links: another
 * wallet's position never opens here, and a link drawn before the change still opens its pool on the same network.
 */
export function setActionLinkScope(next: string | null) {
  if (typeof window === "undefined" || next === scope) return
  scope = next
  // Called while a provider draws: pages that read a link hear of it once that draw is done.
  queueMicrotask(() => {
    for (const listener of scopeListeners) listener()
  })
}

/** Calls `listener` after each change of the network or wallet links are written for. */
export function subscribeActionLinkScope(listener: () => void): () => void {
  scopeListeners.add(listener)
  return () => {
    scopeListeners.delete(listener)
  }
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
  const inMemory = heldIn(scope).states.get(key)
  if (inMemory) return inMemory
  if (typeof window === "undefined") return null
  const kept = stored()[key]
  if (kept && typeof kept === "object" && kept.scope === scope && kept.state && typeof kept.state === "object") return kept.state
  // A link drawn on this network before a sign-in or wallet switch keeps its pool and the page it came from; one to
  // another wallet's position or debt opens nothing.
  if (scope === null) return null
  for (const [at, other] of heldByScope) {
    if (at === scope || networkOfScope(at) !== networkOfScope(scope)) continue
    const state = other.states.get(key)
    if (state && !state.position && !state.debt) return state
  }
  return null
}

/**
 * Changes the address in place to an action's link the page itself wrote (a pool picked in its form): a reload opens
 * what it names, and the address counts as opened in this tab.
 */
export function replaceActionAddress(href: string) {
  replaceAddress(href)
  const state = actionLinkState(href)
  if (state) keepActionLinkState(href, state)
  rememberOpenedAction(`${window.location.pathname}${window.location.search}`)
}

function hold(key: string, state: ActionLinkState) {
  const held = heldIn(scope).states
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

/** Where `identity` stands among the positions or debts linked under `key`, adding it if new. */
function claim(key: string, identity: string): number {
  const { holders } = heldIn(scope)
  const claimed = holders.get(key) ?? []
  if (!claimed.includes(identity)) holders.set(key, [...claimed, identity])
  return (holders.get(key) ?? []).indexOf(identity)
}

type LinkedMarket = { kind: MarketAddressKind; id: string; path: string }

/** The market page a link's ids name, or null while the book does not know it. */
function marketOfLink(product: ActionProduct, state: ActionLinkState): LinkedMarket | null {
  const book = slugBook()
  const at = (kind: MarketAddressKind, id: string | undefined): LinkedMarket | null => {
    if (!id) return null
    const key = book.pageOf.get(`${kind}:${id.toLowerCase()}`)
    const page = key ? book.pages.get(key) : undefined
    return page ? { kind, id: id.toLowerCase(), path: page.path } : null
  }
  if (product === "lend") return at("earn", state.market) ?? at("earn", state.asset)
  if (product === "loop") return at("loop", state.market)
  if (product === "borrow") return state.market ? at("pool", state.market) : at("asset", state.asset)
  return null
}

/** A market page's address for an action: the page's own query (a Loop page's `borrow`), the action, band, position, then the rest. */
function marketActionHref(path: string, word: string, range: string | null, position: number | null, shown: URLSearchParams): string {
  const [pathname, own = ""] = path.split("?")
  const query = new URLSearchParams(own)
  query.set("action", word)
  if (range) query.set("range", range)
  if (position) query.set("position", String(position))
  for (const [key, value] of shown) if (!query.has(key)) query.set(key, value)
  return `${pathname}?${query.toString()}`
}

/** The range word of a band other than the one its page opens on. */
function rangeOfLinked(market: LinkedMarket): string | null {
  const opens = marketIdAt(market.kind, market.path)
  return market.id === opens ? null : actionRangeOf(market.kind, market.id)
}

/**
 * An action's address for a link with these params (`market`, `asset`, `position`, `debt`, `return`, `amount`,
 * `leverage`): its market's page with the action in the query. The ids stay out of the address: the link keeps them in
 * this tab for the page it opens.
 */
export function readableActionPath(product: ActionProduct, kind: ActionKind, params: Record<string, string> = {}): string {
  const state: ActionLinkState = {}
  const shown = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (!value) continue
    if ((HIDDEN as readonly string[]).includes(key)) state[key as keyof ActionLinkState] = value
    else shown.set(key, value)
  }
  const market = marketOfLink(product, state)
  const word = wordOf(product, kind, state)
  // An id the book does not know stays as it was asked for (an answer's `asset=usdc`, a market listed since the page
  // loaded), on the action's short address: the page reads it as before.
  if (!market && product !== "rewards") {
    if (state.asset && !state.market) shown.set("asset", state.asset)
    if (state.market) shown.set("market", state.market)
  }
  let href: string
  if (!market) {
    href = `/${ACTION_PAGE[product]}/${word}${shown.size ? `?${shown.toString()}` : ""}`
  } else {
    const range = rangeOfLinked(market)
    const identity = typeof window === "undefined" ? undefined : (state.position ?? state.debt)
    // The first position on a band opens at the band's address; another one on it adds its place.
    const at = identity ? claim(`${market.path}|${word}|${range ?? ""}`, identity) : 0
    href = marketActionHref(market.path, word, range, at > 0 ? at + 1 : null, shown)
  }
  if (typeof window === "undefined" || Object.keys(state).length === 0) return href
  hold(actionLinkKey(href), state)
  return href
}

/** A link written before addresses were readable (`/actions/repay?market=…&debt=…&return=…`), as today's. */
export function readableOldActionHref(product: ActionProduct, kind: ActionKind, query: URLSearchParams): string {
  const params: Record<string, string> = {}
  for (const [key, value] of query) if ((HIDDEN as readonly string[]).includes(key) || (SHOWN as readonly string[]).includes(key)) params[key] = value
  return readableActionPath(product, kind, params)
}

const shownOf = (url: URL) => {
  const query = new URLSearchParams()
  for (const key of SHOWN) {
    const value = url.searchParams.get(key)
    if (value) query.set(key, value)
  }
  return query
}

/**
 * Today's address of an older short one (`/borrow/gho-usdc-0.01/repay/3`): what the link carried in this tab, else its
 * pool on `network`, the band its ordinal named; an ordinal past the bands names a position this tab no longer knows,
 * so its address asks which one (`position=2`). Null for any other address, or a pool `network` does not list.
 */
export function todayActionHref(href: string, network: AddressNetwork | null): string | null {
  const address = readActionAddress(href)
  if (!address?.slug) return null
  const url = new URL(href, "https://avana.local")
  const shown = shownOf(url)
  const params: Record<string, string> = Object.fromEntries(shown)
  const state = actionLinkState(href)
  if (state) return readableActionPath(address.product, address.kind, { ...params, ...state })
  const target = network ? actionSlugTarget(address.product, network, address.slug) : null
  if (!target) return null
  const asked = url.searchParams.get("asset")
  if (address.ordinal) {
    const band = actionBandAt(target, address.ordinal)
    if (!band) return marketActionHref(target.path, address.word, null, 2, shown)
    params.market = band
  } else if (target.kind === "asset") params.asset = target.id
  else params.market = target.id
  if (target.kind === "pool" && asked) params.asset = assetInPoolSpoke(target.path, asked) ?? asked
  return readableActionPath(address.product, address.kind, params)
}

export type ResolvedActionLink = ActionAddress & { query: URLSearchParams }

/**
 * The params an action address opens with, the way the action pages read them (`market`, `asset`, `position`, `debt`,
 * `return`, `amount`, `leverage`): what its link carries, else its market page's band on `network`.
 */
export function resolveActionLink(href: string, network: AddressNetwork | null): ResolvedActionLink | null {
  const address = readActionAddress(href)
  if (!address) return null
  const url = new URL(href, "https://avana.local")
  const query = shownOf(url)
  const state = actionLinkState(href)
  if (state) {
    for (const [key, value] of Object.entries(state)) if (value) query.set(key, value)
    return { ...address, query }
  }
  const asked = url.searchParams.get("asset")
  if (asked) query.set("asset", asked)
  if (address.market) {
    const page = actionMarketPage(address.market.kind, address.market.path)
    // Another network's page, or a position this tab never linked to: the page asks which.
    if (!page || (network && address.market.path.split("/")[2] !== network) || address.position) return { ...address, query }
    const band = address.range ? actionBandOfRange(page, address.range) : page.id
    if (!band) return { ...address, query }
    if (page.kind === "asset") query.set("asset", band)
    else query.set("market", band)
    if (page.kind === "pool" && asked) query.set("asset", assetInPoolSpoke(page.path, asked) ?? asked)
    return { ...address, query }
  }
  const market = url.searchParams.get("market")
  if (market && !address.slug) query.set("market", market)
  const target = address.slug && network ? actionSlugTarget(address.product, network, address.slug) : null
  // An ordinal names a band of the pool, else one of the wallet's positions this tab linked to: without that link,
  // the page asks which.
  if (address.ordinal) {
    const band = target ? actionBandAt(target, address.ordinal) : null
    if (band) query.set("market", band)
    return { ...address, query }
  }
  if (target?.kind === "asset") query.set("asset", target.id)
  else if (target) query.set("market", target.id)
  if (target?.kind === "pool" && asked) query.set("asset", assetInPoolSpoke(target.path, asked) ?? asked)
  return { ...address, query }
}

/** For tests: forgets the links written so far. */
export function resetActionLinksForTests() {
  heldByScope.clear()
  built = null
  scope = null
}
