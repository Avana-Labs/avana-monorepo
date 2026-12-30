/**
 * Swap's address: the Trade page's own (`/`) with the action in the query, then the tokens and the page it came from
 * (`/?action=swap&from=usdc&return=/portfolio`). next.config.mjs serves it with the Swap page, which /actions/swap still opens.
 */
export const SWAP_HREF = "/?action=swap"

export function swapHref(params: { from?: string; to?: string; return?: string } = {}): string {
  const query = new URLSearchParams({ action: "swap" })
  for (const key of ["from", "to", "return"] as const) if (params[key]) query.set(key, params[key]!)
  return `/?${query.toString()}`
}

/** Whether an address is Swap's, at either address (`/?action=swap`, /actions/swap). */
export function isSwapAddress(href: string): boolean {
  try {
    const url = new URL(href, "https://avana.invalid")
    return /^\/actions\/swap\/?$/i.test(url.pathname) || (url.pathname === "/" && url.searchParams.get("action") === "swap")
  } catch {
    return false
  }
}
