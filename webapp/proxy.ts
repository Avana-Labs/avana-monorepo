import { type NextRequest, NextResponse } from "next/server"
import { buildContentSecurityPolicy } from "@/lib/content-security-policy.mjs"
import { isUnknownMarketPath, leveragePairPage, sepoliaAddressToLookUp } from "@/app/lib/market-address/unknown-market-path"

/** A shared chat's address whose token no link has (app/share/[token]: 48 hex digits). */
const isMalformedShareLink = (pathname: string) => /^\/share\/[^/]+\/?$/.test(pathname) && !/^\/share\/[0-9a-f]{48}\/?$/.test(pathname)

/** A Sepolia address the app does not ship with, asked of the chain's lists (app/api/market-address); false when they cannot answer, for the page to decide. */
async function sepoliaListsNoMarketAt(request: NextRequest, pathname: string, search: string): Promise<boolean> {
  const address = sepoliaAddressToLookUp(pathname, search)
  if (!address) return false
  try {
    const url = new URL("/api/market-address", request.url)
    url.searchParams.set("kind", address.kind)
    url.searchParams.set("path", address.path)
    const answer = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(5_000) })
    if (!answer.ok) return false
    return (await answer.json())?.known === false
  } catch {
    return false
  }
}

/**
 * Per-request CSP nonce. Setting the CSP (with the nonce) on the forwarded REQUEST headers lets
 * Next.js apply the same nonce to its own framework <script> tags automatically; the app's inline
 * scripts read the nonce from `x-nonce`. This replaces the blanket `script-src 'unsafe-inline'`
 * in production with a nonce + strict-dynamic policy.
 */
export async function proxy(request: NextRequest) {
  const isDev = process.env.NODE_ENV === "development"
  const nonce = btoa(crypto.randomUUID())
  const csp = buildContentSecurityPolicy({ nonce, isDev })

  const requestHeaders = new Headers(request.headers)
  requestHeaders.set("x-nonce", nonce)
  requestHeaders.set("content-security-policy", csp)

  // An address that names no market or chat is served by the 404 page, with its 404 status.
  const { pathname, search } = request.nextUrl
  // A Leverage pair's address without its debt opens the pair's page.
  const pairPage = leveragePairPage(pathname, search)
  if (pairPage) return NextResponse.redirect(new URL(pairPage, request.url))
  const unknown =
    isUnknownMarketPath(pathname, search) || isMalformedShareLink(pathname) || (await sepoliaListsNoMarketAt(request, pathname, search))
  const response = unknown
    ? NextResponse.rewrite(new URL("/404", request.url), { request: { headers: requestHeaders } })
    : NextResponse.next({ request: { headers: requestHeaders } })
  response.headers.set("content-security-policy", csp)
  return response
}

export const config = {
  matcher: [
    // Run on document requests; skip static assets and image optimization (they need no CSP and
    // stay cacheable). Also skip the router's own prefetches, which bring data, never a page a browser opens; a page a
    // browser fetches ahead (`purpose: prefetch`) needs its CSP like any other.
    {
      // Skip `/api/*`: JSON needs no CSP, and skipping lets an edge cache HIT answer at the edge. Skip the error-report tunnel (`/monitoring`, app/monitoring/route.ts): a POST of SDK envelopes needs no CSP.
      source:
        "/((?!api/|_next/static|_next/image|monitoring|favicon.ico|.*\\.(?:png|jpg|jpeg|gif|svg|ico|webp|txt|xml)$).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
      ],
    },
    // The pages whose address holds a visitor's own words: "/earn/sandbox/x.txt" is a page, not a file.
    {
      source: "/(actions|activity|ask|borrow|earn|leverage|share|umbrella)/(.*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
      ],
    },
  ],
}
