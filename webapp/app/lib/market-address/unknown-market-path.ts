import type { MarketAddressKind } from "./book"
import { SANDBOX_MARKET_ADDRESSES } from "./sandbox-addresses"
import { SEPOLIA_MARKET_ADDRESSES } from "./sepolia-addresses"

/** The action words each page's readable action addresses end in (ACTION_ROUTE_WORDS in next.config.mjs). */
const ACTION_WORDS: Readonly<Record<string, ReadonlySet<string>>> = {
  borrow: new Set(["pledge", "borrow", "repay", "remove", "collect"]),
  earn: new Set(["deposit", "withdraw"]),
  leverage: new Set(["open", "increase", "deleverage", "close"]),
}

const sandboxPaths = new Set(SANDBOX_MARKET_ADDRESSES.map((entry) => entry.path.toLowerCase()))
const sepoliaPaths = new Set(SEPOLIA_MARKET_ADDRESSES.map((entry) => entry.path.toLowerCase()))

function segment(value: string): string {
  try {
    return decodeURIComponent(value).toLowerCase()
  } catch {
    return value.toLowerCase()
  }
}

type MarketAddressRead = { network: string; kind: MarketAddressKind; path: string }

/** The market a market page's address would name, in the book's form (`?borrow=` for a Leverage page); null for any other address. */
function marketAddressOf(pathname: string, search: string): MarketAddressRead | "no-market" | null {
  const parts = pathname.split("/").filter(Boolean).map(segment)
  const [page, network, ...rest] = parts
  if (!page || !network || !ACTION_WORDS[page]) return null
  // An action's readable address (/earn/gho/deposit, /leverage/eth-usdt/open/2) is the action route's.
  if (ACTION_WORDS[page]!.has(rest[0] ?? "")) return null
  const kind: MarketAddressKind | null =
    page === "earn"
      ? rest.length === 1 ? "earn" : null
      : page === "leverage"
        ? rest.length === 2 ? "loop" : null
        : rest.length === 3 && rest[0] === "collateral" ? "pool" : rest.length === 3 && rest[0] === "borrowable" ? "asset" : null
  if (!kind) return null
  if (network !== "sandbox" && network !== "sepolia") return "no-market"
  const path = `/${parts.join("/")}`
  if (kind !== "loop") return { network, kind, path }
  const borrow = new URLSearchParams(search).get("borrow")
  return borrow ? { network, kind, path: `${path}?borrow=${segment(borrow)}` } : "no-market"
}

/**
 * Whether a market page's address names no market, decided before the page renders (a page streams its shell with a
 * 200 before its own check runs): a network other than Sandbox or Sepolia, or a Sandbox address the Sandbox does not
 * list. A Sepolia address the app does not ship with is left to `sepoliaAddressToLookUp`: the chain may have listed it since.
 */
export function isUnknownMarketPath(pathname: string, search = ""): boolean {
  const address = marketAddressOf(pathname, search)
  if (address === "no-market") return true
  if (!address || address.network !== "sandbox") return false
  return !sandboxPaths.has(address.path)
}

/** A Sepolia market address the app does not ship with, for the chain's own lists to answer before the page renders; null for any other. */
export function sepoliaAddressToLookUp(pathname: string, search = ""): { kind: MarketAddressKind; path: string } | null {
  const address = marketAddressOf(pathname, search)
  if (!address || address === "no-market" || address.network !== "sepolia" || sepoliaPaths.has(address.path)) return null
  return { kind: address.kind, path: address.path }
}

const loopPaths = [...SANDBOX_MARKET_ADDRESSES, ...SEPOLIA_MARKET_ADDRESSES].flatMap((entry) => (entry.kind === "loop" ? [entry.path.toLowerCase()] : []))

/**
 * A Leverage address with no `?borrow=`, or with a debt the pair is not lent in: the pair's page with the debt it is
 * (the first listed), for the address to open that page; null for any other address.
 */
export function leveragePairPage(pathname: string, search = ""): string | null {
  const parts = pathname.split("/").filter(Boolean).map(segment)
  const [page, network, ...rest] = parts
  if (page !== "leverage" || (network !== "sandbox" && network !== "sepolia") || rest.length !== 2) return null
  const base = `/${parts.join("/")}?borrow=`
  const borrow = new URLSearchParams(search).get("borrow")
  const pairs = loopPaths.filter((path) => path.startsWith(base))
  if (borrow && pairs.includes(base + segment(borrow))) return null
  return pairs[0] ?? null
}
