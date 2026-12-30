import { SANDBOX_MARKET_ADDRESSES } from "./sandbox-addresses"

/** The action words each page's readable action addresses end in (ACTION_ROUTE_WORDS in next.config.mjs). */
const ACTION_WORDS: Readonly<Record<string, ReadonlySet<string>>> = {
  borrow: new Set(["pledge", "borrow", "repay", "remove", "collect"]),
  earn: new Set(["deposit", "withdraw"]),
  leverage: new Set(["open", "increase", "deleverage", "close"]),
}

const sandboxPaths = new Set(SANDBOX_MARKET_ADDRESSES.map((entry) => entry.path.toLowerCase()))

function segment(value: string): string {
  try {
    return decodeURIComponent(value).toLowerCase()
  } catch {
    return value.toLowerCase()
  }
}

/**
 * Whether a market page's address names no market, decided before the page renders (a page streams its shell with a
 * 200 before its own check runs): a network other than Sandbox or Sepolia, or a Sandbox address the Sandbox does not
 * list. A Sepolia address is left to its page, which reads the chain for markets listed since the app was built.
 */
export function isUnknownMarketPath(pathname: string, search = ""): boolean {
  const parts = pathname.split("/").filter(Boolean).map(segment)
  const [page, network, ...rest] = parts
  if (!page || !network || !ACTION_WORDS[page]) return false
  // An action's readable address (/earn/gho/deposit, /leverage/eth-usdt/open/2) is the action route's.
  if (ACTION_WORDS[page]!.has(rest[0] ?? "")) return false
  const shape =
    page === "earn" ? rest.length === 1 : page === "leverage" ? rest.length === 2 : rest.length === 3 && (rest[0] === "collateral" || rest[0] === "borrowable")
  if (!shape) return false
  if (network !== "sandbox" && network !== "sepolia") return true
  if (network === "sepolia") return false
  const path = `/${parts.join("/")}`
  if (page !== "leverage") return !sandboxPaths.has(path)
  const borrow = new URLSearchParams(search).get("borrow")
  return !borrow || !sandboxPaths.has(`${path}?borrow=${segment(borrow)}`)
}
