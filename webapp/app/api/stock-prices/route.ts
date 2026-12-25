import { NextResponse } from "next/server"
import { assertSameOriginRead } from "../_lib/request-guards"
import { REVALIDATE_SECONDS, fetchStockTickerPrices } from "./fetch-stock-prices"

/** The fixture (price-fixture.ts, seeded from the token registry) is always the fallback, so a failed fetch never leaves a stock unpriced. */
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
