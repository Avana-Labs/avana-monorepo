/**
 * Network modes: the entries of Preferences → Network. A chain mode runs on a deployment of the
 * Avana contracts (wallet, routers, services/convex); Sandbox runs every product in this browser
 * tab against a simulated $1M portfolio, with no wallet, sign-in or signature.
 *
 * The mode is tab-scoped (sessionStorage) and mirrored into a session cookie so server renders
 * read the same mode. A new tab opens on the default, Sandbox, unless a wallet finished onboarding
 * on a chain mode in this browser: then it opens on that chain mode (`LAST_CHAIN_MODE_STORAGE_KEY`).
 */
import { actionOfHref, resolveActionCloseHref } from "@/app/lib/action-system/contracts"
import { chainIds, type ChainKey } from "@/app/lib/chains"

export type NetworkModeId = "anvil" | "sandbox" | "ethereum-sepolia" | "base-sepolia"

export type NetworkMode = {
  id: NetworkModeId
  label: string
  shortLabel?: string
  kind: "chain" | "sandbox"
  chainKey?: ChainKey
  chainId?: number
}

export const NETWORK_MODE_STORAGE_KEY = "avana.network-mode"
export const NETWORK_MODE_COOKIE = "avana_network_mode"
export const DEFAULT_NETWORK_MODE: NetworkModeId = "sandbox"
export const LAST_CHAIN_MODE_STORAGE_KEY = "avana.network-mode.last-chain"
/** The tab's own cookie ends with the browser session, so without it the first page of the next visit was rendered in Sandbox and then loaded again. */
export const LAST_CHAIN_MODE_COOKIE = "avana_last_chain_mode"
export const LAST_CHAIN_MODE_COOKIE_SECONDS = 31_536_000

export const ETHEREUM_SEPOLIA_CHAIN_ID = 11155111
export const BASE_SEPOLIA_CHAIN_ID = 84532

const LOCAL_CHAIN_IDS = new Set([31337, 31338])

const MODES: Readonly<Record<NetworkModeId, NetworkMode>> = {
  anvil: { id: "anvil", label: "Anvil", kind: "chain", chainKey: "ethereum" },
  sandbox: { id: "sandbox", label: "Sandbox", kind: "sandbox" },
  "ethereum-sepolia": {
    id: "ethereum-sepolia",
    label: "Ethereum Sepolia",
    shortLabel: "Sepolia",
    kind: "chain",
    chainKey: "ethereum",
    chainId: ETHEREUM_SEPOLIA_CHAIN_ID,
  },
  "base-sepolia": {
    id: "base-sepolia",
    label: "Base Sepolia",
    kind: "chain",
    chainKey: "base",
    chainId: BASE_SEPOLIA_CHAIN_ID,
  },
}

export function isNetworkModeRolloutEnabled(): boolean {
  return process.env.NEXT_PUBLIC_AVANA_SANDBOX_MODE === "1"
}

function isHostedBuild(): boolean {
  return process.env.NEXT_PUBLIC_AVANA_HOSTED_BUILD === "1"
}

/** Never a hosted build, never a Sepolia one. */
function isLocalAnvilBuild(): boolean {
  return !isHostedBuild() && LOCAL_CHAIN_IDS.has(chainIds().ethereum)
}

/**
 * The modes this build lists, in menu order: Ethereum Sepolia and Sandbox, the testnet's two networks. Anvil is
 * listed only in a developer build on the local chain (`isLocalAnvilBuild`), so local development keeps its chain mode
 * while every other build's selector offers Sandbox and Sepolia alone. The testnet runs on Ethereum Sepolia only, so
 * Base Sepolia is not listed (its mode stays defined above); a tab that still has an unlisted mode saved opens as a
 * new tab would.
 */
export function availableNetworkModes(): readonly NetworkMode[] {
  const ids: NetworkModeId[] = ["ethereum-sepolia", "sandbox"]
  if (isLocalAnvilBuild()) ids.push("anvil")
  return ids.map((id) => networkModeFor(id))
}

export function networkModeFor(id: NetworkModeId): NetworkMode {
  const mode = MODES[id]
  if (id !== "anvil") return mode
  return { ...mode, chainId: chainIds().ethereum }
}

export function parseNetworkMode(value: string | null | undefined): NetworkModeId | null {
  if (!value) return null
  return availableNetworkModes().some((mode) => mode.id === value) ? (value as NetworkModeId) : null
}

export function isNetworkModeDeployed(id: NetworkModeId): boolean {
  const mode = networkModeFor(id)
  if (mode.kind === "sandbox") return true
  const buildChainId = chainIds()[mode.chainKey ?? "ethereum"]
  if (id === "anvil") return LOCAL_CHAIN_IDS.has(buildChainId)
  return buildChainId === mode.chainId
}

export const SWITCH_CHAIN_MODE: NetworkModeId = "ethereum-sepolia"

export function deployedChainModes(): NetworkMode[] {
  const deployed = availableNetworkModes().filter((mode) => mode.kind === "chain" && isNetworkModeDeployed(mode.id))
  return [
    ...deployed.filter((mode) => mode.id === SWITCH_CHAIN_MODE),
    ...deployed.filter((mode) => mode.id !== SWITCH_CHAIN_MODE),
  ]
}

/** Null when no listed chain mode is deployed: such a flow must not switch, since an undeployed mode only shows empty states and 404s its market pages. */
export function defaultChainMode(): NetworkModeId | null {
  return deployedChainModes()[0]?.id ?? null
}


const MARKET_SLUG_PREFIXES: ReadonlyArray<readonly [string, NetworkModeId]> = [
  ["base-sepolia-", "base-sepolia"],
  ["sepolia-", "ethereum-sepolia"],
]

export function networkModeOfMarketSlug(slug: string): NetworkModeId | null {
  return MARKET_SLUG_PREFIXES.find(([prefix]) => slug.startsWith(prefix))?.[1] ?? null
}

const MODE_SCOPED_ROUTES = [
  "/actions/",
  "/borrow/sandbox/",
  "/borrow/sepolia/",
  "/earn/sandbox/",
  "/earn/sepolia/",
  "/leverage/sandbox/",
  "/leverage/sepolia/",
  "/activity/",
]

export function networkSwitchDestination(pathname: string, target: NetworkModeId): string {
  if (pathname.startsWith("/sandbox/")) return target === "sandbox" ? pathname : "/portfolio"
  if (target === "sandbox" && (pathname === "/onboarding" || pathname.startsWith("/onboarding/"))) return "/"
  // Swap is one form on every network, so it stays open like any list page.
  if (pathname === "/actions/swap") return pathname
  // An action names a pool of the network it was opened on: the other network opens the product's list.
  const action = actionOfHref(pathname)
  if (action) return resolveActionCloseHref(action.product)
  if (!MODE_SCOPED_ROUTES.some((route) => pathname.startsWith(route))) return pathname
  const product = pathname.match(/^\/(earn|borrow|leverage)\//)?.[1]
  return product ? `/${product}` : "/portfolio"
}
