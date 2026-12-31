import type { MarketAddressKind } from "@/app/lib/market-address/book"
import type { ActionKind, ActionProduct, ActionRef } from "./contracts"

/**
 * An action's address: its market's own page with the action in the query, the band (`range`) when it is not the one
 * the page opens on, and `position` for a second position on one band. An action that names no market keeps a short one.
 *   /borrow/sepolia/collateral/uniswap-v3-stable/usdc-usdt-0.01?action=borrow&range=custom
 *   /leverage/sepolia/uniswap-v4-dynamic-stable/usdc-usdt?borrow=usdc&action=close&position=2
 *   /earn/sepolia/usdc?action=deposit   /borrow/pledge   /rewards/redeem
 * An older short one (`/borrow/<pool name>/<word>[/<n>]`) still reads as its action and opens today's address.
 * No imports beyond types, so the link guards (safe-links.ts) can read an address too.
 */

/** The page an action's address sits under. */
export const ACTION_PAGE: Readonly<Record<ActionProduct, string>> = { borrow: "borrow", lend: "earn", loop: "leverage", rewards: "rewards" }

/** Each page's action words, the `action` of an address (also next.config.mjs, which serves them). */
export const ACTION_WORDS: Readonly<Record<ActionProduct, Readonly<Record<string, ActionKind>>>> = {
  borrow: { pledge: "supply", borrow: "borrow", repay: "repay", remove: "remove", collect: "claim" },
  lend: { deposit: "deposit", withdraw: "withdraw" },
  loop: { open: "loop", increase: "loop", deleverage: "deleverage", close: "close" },
  rewards: { redeem: "claim" },
}

const PRODUCT_OF_PAGE: Readonly<Record<string, ActionProduct>> = { borrow: "borrow", earn: "lend", leverage: "loop", rewards: "rewards" }

export type ActionAddress = ActionRef & {
  page: string
  word: string
  /** The market page the address sits on (its path as the book holds it: lower case, a Loop page's `?borrow=`). */
  market: { kind: MarketAddressKind; path: string } | null
  /** The band the address names, when not the one its page opens on. */
  range: string | null
  /** A second (or later) position on one band. */
  position: number | null
  /** An older short address's pool name and ordinal. */
  slug: string | null
  ordinal: number | null
}

/** The action a page's word opens (`/actions/<word>?…` as next.config.mjs serves an address), or null. */
export function actionOfPageWord(page: string, word: string): ActionRef | null {
  const product = Object.hasOwn(PRODUCT_OF_PAGE, page) ? PRODUCT_OF_PAGE[page]! : null
  const words = product ? ACTION_WORDS[product] : null
  return product && words && Object.hasOwn(words, word) ? { product, kind: words[word]! } : null
}

const SLUG = /^[a-z0-9][a-z0-9.-]*$/
const ORDINAL = /^[1-9]\d*$/
const NETWORK = /^(sandbox|sepolia)$/

/** The market page a path names by its shape, or null. */
function marketOfPath(page: string, parts: readonly string[], query: URLSearchParams): ActionAddress["market"] {
  if (!NETWORK.test(parts[0] ?? "") || parts.some((part) => !SLUG.test(part))) return null
  const path = `/${page}/${parts.join("/")}`
  if (page === "earn" && parts.length === 2) return { kind: "earn", path }
  if (page === "borrow" && parts.length === 4 && parts[1] === "collateral") return { kind: "pool", path }
  if (page === "borrow" && parts.length === 4 && parts[1] === "borrowable") return { kind: "asset", path }
  if (page === "leverage" && parts.length === 3) {
    const debt = query.get("borrow")?.toLowerCase()
    return debt && SLUG.test(debt) ? { kind: "loop", path: `${path}?borrow=${debt}` } : null
  }
  return null
}

function lower(value: string): string {
  try {
    return decodeURIComponent(value).toLowerCase()
  } catch {
    return value.toLowerCase()
  }
}

/** The action at an address (its path and query; a hash is ignored), or null for any other page. */
export function readActionAddress(href: string | null | undefined): ActionAddress | null {
  const match = /^\/(borrow|earn|leverage|rewards)((?:\/[^/?#]+){1,4})\/?(\?[^#]*)?(?:#.*)?$/.exec(href ?? "")
  if (!match) return null
  const page = match[1]!
  const parts = match[2]!.slice(1).split("/").map(lower)
  const query = new URLSearchParams(match[3] ?? "")
  const asked = query.get("action")
  if (asked !== null) {
    const market = marketOfPath(page, parts, query)
    const action = market ? actionOfPageWord(page, asked.toLowerCase()) : null
    if (!market || !action) return null
    const range = query.get("range")?.toLowerCase() ?? null
    const position = query.get("position")
    if (range !== null && !SLUG.test(range)) return null
    if (position !== null && (!ORDINAL.test(position) || Number(position) < 2)) return null
    return { ...action, page, word: asked.toLowerCase(), market, range, position: position === null ? null : Number(position), slug: null, ordinal: null }
  }
  const [first, second, third] = parts
  const none = { market: null, range: null, position: null, slug: null, ordinal: null }
  if (parts.length === 1) {
    const action = actionOfPageWord(page, first!)
    return action && { ...action, page, word: first!, ...none }
  }
  if (parts.length > 3) return null
  const action = actionOfPageWord(page, second!)
  if (!action || action.product === "rewards" || !SLUG.test(first!)) return null
  if (third !== undefined && (!ORDINAL.test(third) || Number(third) < 2)) return null
  return { ...action, page, word: second!, ...none, slug: first!, ordinal: third === undefined ? null : Number(third) }
}
