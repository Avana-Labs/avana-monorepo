import "server-only"
import { isNetworkModeDeployed, networkModeFor, networkModeOfMarketSlug, type NetworkModeId } from "@/app/lib/network-mode/modes"
import { readNetworkMode } from "@/app/lib/network-mode/server"

export type SandboxMarketScope = "lend" | "pool" | "asset" | "loop"

async function sandboxHas(scope: SandboxMarketScope, slug: string): Promise<boolean> {
  if (scope === "loop") {
    const { getMultiplyMarketById } = await import("@sandbox/app/lib/multiply-system/catalog")
    return Boolean(getMultiplyMarketById(slug.split("--")[0]!))
  }
  const { sandboxServerQuery } = await import("./server-reads")
  const rows = (await sandboxServerQuery("markets:listMarketSnapshots")) as ReadonlyArray<{ scope: string; slug: string }> | null
  return Boolean(rows?.some((row) => row.scope === scope && row.slug.toLowerCase() === slug))
}

export async function networkWithoutSandboxMarket(scope: SandboxMarketScope, routeId: string): Promise<string | null> {
  const mode: NetworkModeId | null = await readNetworkMode()
  if (mode === null || mode === "sandbox" || !isNetworkModeDeployed("sandbox")) return null
  let slug: string
  try {
    slug = decodeURIComponent(routeId).toLowerCase()
  } catch {
    return null
  }
  if (networkModeOfMarketSlug(slug)) return null
  const found = await sandboxHas(scope, slug).catch(() => false)
  const network = networkModeFor(mode)
  return found ? (network.shortLabel ?? network.label) : null
}
