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
 * Pool names in action addresses. A pool is named by its market page's last part: the token on Earn
 * (`usdc`), the pair on Borrow and Loop (`gho-usdc`, `usdc-usdt-0.01`), a borrowable token (`gho`) when the link names
 * a token and no pool. Where two pools on one network share that name (one pair on two Spokes), the one on the newest
 * Uniswap version keeps it (`gho-usdc`) and each other adds its Spoke: the Uniswap version alone when that tells them
 * apart (`gho-usdc-v2`), else the Spoke's short name (`gho-v2-volatile`); two loops of one pool add the token they
 * borrow. The name with its own version (`gho-usdc-v4`) still opens the pool that keeps the plain one. Every band of
 * one pool shares its page, so it shares its name too; each band has a fixed ordinal, the band its page opens on first
 * and the others in id order (`/borrow/gho-usdc-0.01/pledge/3`), the same in every tab. A position or debt opens at its
 * band's address; a second one on one band takes an ordinal after the bands'.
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
  /** `<kind>:<id>` → its band's ordinal and how many bands its pool has. */
  bandsOf: Map<string, { ordinal: number; count: number }>
}

const byId = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true })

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
  for (const held of idsAt.values()) {
    // The band the page opens on first, then the others in id order: the same ordinal for one band everywhere.
    const opens = marketIdAt(held.entry.kind, held.entry.path)
    held.ids.sort((a, b) => (a === opens ? -1 : b === opens ? 1 : byId(a, b)))
    held.ids.forEach((id, index) => book.bandsOf.set(`${held.entry.kind}:${id}`, { ordinal: index + 1, count: held.ids.length }))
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

/** The band an address's ordinal names on a pool with more than one, or null (an ordinal past the bands names a position). */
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
  /** `<address without ordinal>` (with `#<band>` on a pool of several bands) → the positions or debts holding it, in the order they were met. */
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

/** The band a link names on a pool with more than one, with its ordinal, or null. */
function bandOf(product: ActionProduct, market: string | undefined): { ordinal: number; count: number } | null {
  const kind: MarketAddressKind | null = product === "borrow" ? "pool" : product === "loop" ? "loop" : null
  if (!kind || !market) return null
  const band = slugBook().bandsOf.get(`${kind}:${market.toLowerCase()}`)
  return band && band.count > 1 ? band : null
}

/** Where `identity` stands among the positions or debts linked under `key`, adding it if new. */
function claim(key: string, identity: string): number {
  const { holders } = heldIn(scope)
  const claimed = holders.get(key) ?? []
  if (!claimed.includes(identity)) holders.set(key, [...claimed, identity])
  return (holders.get(key) ?? []).indexOf(identity)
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
  const band = slug ? bandOf(product, state.market) : null
  let path = band && band.ordinal > 1 ? `${base}/${band.ordinal}` : base
  if (typeof window === "undefined" || Object.keys(state).length === 0) return `${path}${search}`
  const identity = slug ? (state.position ?? state.debt) : undefined
  if (identity && band) {
    // The first position on a band opens at the band's address; another one on it after every band's ordinal.
    if (claim(`${base}#${band.ordinal}`, identity) > 0) path = `${base}/${band.count + claim(`${base}#more`, identity) + 1}`
  } else if (identity) {
    const at = claim(base, identity)
    if (at > 0) path = `${base}/${at + 1}`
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
