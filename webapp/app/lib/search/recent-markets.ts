"use client"

import { useEffect } from "react"
import { usePathname } from "next/navigation"
import { marketIdAt, type MarketAddressKind } from "@/app/lib/market-address/book"

/** The search palette's Recent list: result ids (`pool-…`, `borrow-…`, `lend-…`, `loop-…`), newest first. */
export const RECENT_KEY = "avana.search.recent"
export const RECENT_LIMIT = 5

export function readRecentIds(): string[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(RECENT_KEY) ?? "[]")
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string").slice(0, RECENT_LIMIT) : []
  } catch {
    return []
  }
}

export function rememberRecent(id: string) {
  if (id.startsWith("page:")) return
  try {
    const next = [id, ...readRecentIds().filter((item) => item !== id)].slice(0, RECENT_LIMIT)
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(next))
  } catch {
    // Private mode: recent chips are a convenience only.
  }
}

/** The search result id of each kind of market page. */
const RESULT_PREFIX: Readonly<Record<MarketAddressKind, string>> = { earn: "lend", asset: "borrow", pool: "pool", loop: "loop" }

/** The kind of market page an address is, from its first segments. */
function kindAt(pathname: string): MarketAddressKind | null {
  const parts = pathname.split("/")
  if (parts[1] === "earn" && parts.length === 4) return "earn"
  if (parts[1] === "borrow" && parts[3] === "borrowable") return "asset"
  if (parts[1] === "borrow" && parts[3] === "collateral") return "pool"
  if (parts[1] === "leverage" && parts.length === 5) return "loop"
  return null
}

/** The search result id of the market at an address (a Loop page's `?borrow=` names its debt), or null. */
export function recentIdAt(pathname: string, search: string): string | null {
  const kind = kindAt(pathname)
  if (!kind) return null
  const borrow = new URLSearchParams(search).get("borrow")
  const path = kind === "loop" && borrow ? `${pathname}?borrow=${borrow}` : pathname
  const id = marketIdAt(kind, path)
  return id ? `${RESULT_PREFIX[kind]}-${id}` : null
}

/** Each market page the visitor opens, from search or any list, joins the palette's Recent list. */
export function useRememberMarketVisits() {
  const pathname = usePathname() ?? ""
  useEffect(() => {
    const id = recentIdAt(pathname, window.location.search)
    if (id) rememberRecent(id)
  }, [pathname])
}
