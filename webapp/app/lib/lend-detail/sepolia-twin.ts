import "server-only"
import { marketOfRoute } from "@/app/lib/market-address/route-segments"
import { getLendMarketDetailFromConvex } from "./convex-detail"

/** The Sepolia Earn market of a Sandbox Earn address's token (USDC), for a Sepolia tab to offer in its place; undefined when Sepolia lists none. */
export async function sepoliaEarnTwin(token: string): Promise<{ href: string; symbol: string } | undefined> {
  const twin = await marketOfRoute("earn", "sepolia", [token])
  const detail = twin.found ? await getLendMarketDetailFromConvex(twin.id) : null
  return detail ? { href: twin.path, symbol: detail.hero.symbol } : undefined
}
