import { createHash, timingSafeEqual } from "node:crypto"
import { revalidateTag } from "next/cache"
import { MARKET_HISTORY_TAG } from "@/app/lib/detail-page/market-cache-tags"

function digest(value: string) {
  return createHash("sha256").update(value).digest()
}

/** Convex calls this after committing a verified market listing. */
export function POST(request: Request) {
  const secret = process.env.MARKET_HISTORY_REVALIDATION_SECRET
  if (!secret || secret.length < 32) return new Response(null, { status: 503 })
  const authorization = request.headers.get("authorization") ?? ""
  if (!timingSafeEqual(digest(authorization), digest(`Bearer ${secret}`))) {
    return new Response(null, { status: 401 })
  }
  revalidateTag(MARKET_HISTORY_TAG, { expire: 0 })
  return new Response(null, { status: 204 })
}
