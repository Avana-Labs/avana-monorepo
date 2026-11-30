import type { Metadata } from "next"
import { fetchBorrowPage } from "@/app/lib/data/providers/borrow"
import { buildSeoMetadata } from "@/app/lib/seo-metadata"
import { LiquidityPoolsClient } from "./liquidity-pools-client"

export const metadata: Metadata = buildSeoMetadata({
  title: "Liquidity Pools",
  path: "/liquidity-pools",
  index: true,
  description: "Explore supported liquidity pools, their ranges and LP collateral markets.",
})

/** The former Multiply market-list layout, using the live LP market catalog. */
export default async function LiquidityPoolsPage() {
  const { poolCatalog } = await fetchBorrowPage()
  return <LiquidityPoolsClient markets={poolCatalog} />
}
