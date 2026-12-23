import { NextResponse } from "next/server"
import { assertSameOriginRead } from "../_lib/request-guards"
import { REVALIDATE_SECONDS, fetchStockTickerPrices } from "./fetch-stock-prices"

/**
 * Live tokenized-stock prices for the Sandbox engine — the stock twin of app/api/fx-rates. The Sandbox stores everything in
 * USD; tokenized equities have no DefiLlama coverage, so this route fetches a free stock provider
 * server-side and returns `{ TICKER: priceUsd }`, which the client overlays on the canonical store.
 *
 * Provider-agnostic: keyless Yahoo Finance by default (its v8 chart endpoint, no key — like the
 * keyless fx-rates endpoint), or Finnhub when `STOCK_PRICE_API_KEY` is set (key stays server-side).
 * The fixture (price-fixture.ts, seeded from the token registry) is always the fallback, so a failed
 * fetch never leaves a stock unpriced. SpaceX (SPCX) is private and carries no public quote, so it
 * is excluded from the registry's stock ids and never requested.
 */
export async function GET(request: Request) {
  // Same-origin-only (see fx-rates/route.ts): keeps other sites from borrowing this app's egress.
  if (!assertSameOriginRead(request)) {
    return NextResponse.json({ result: "error", prices: null }, { status: 403 })
  }

  try {
    const prices = await fetchStockTickerPrices()
    if (Object.keys(prices).length === 0) {
      return NextResponse.json({ result: "error", prices: null }, { status: 502 })
    }
    return NextResponse.json(
      { result: "success", prices },
      {
        headers: {
          "Cache-Control": `public, max-age=${REVALIDATE_SECONDS}, s-maxage=${REVALIDATE_SECONDS}, stale-while-revalidate=${REVALIDATE_SECONDS}`,
        },
      },
    )
  } catch {
    return NextResponse.json({ result: "error", prices: null }, { status: 502 })
  }
}
