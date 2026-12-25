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
  /** The short name where space is tight or the chain is implied (the header switch, the onboarding title). */
  shortLabel?: string
  kind: "chain" | "sandbox"
  /** Chain view a chain mode runs on (the app's Ethereum or Base chain). */
  chainKey?: ChainKey
  /** EVM chain id of a chain mode's network. Anvil uses the build's local chain id. */
  chainId?: number
}

export const NETWORK_MODE_STORAGE_KEY = "avana.network-mode"
export const NETWORK_MODE_COOKIE = "avana_network_mode"
/** New visitors land in Sandbox: every product, no wallet, nothing deployed needed. */
export const DEFAULT_NETWORK_MODE: NetworkModeId = "sandbox"
/** localStorage: the chain mode an onboarded wallet last used in this browser; a new tab opens there. */
export const LAST_CHAIN_MODE_STORAGE_KEY = "avana.network-mode.last-chain"
/**
 * The same mode for the server: a year's copy of `LAST_CHAIN_MODE_STORAGE_KEY`. The tab's own cookie ends with the
 * browser session, so without it the first page of the next visit was rendered in Sandbox and then loaded again.
 */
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

/** Rollout flag: Sandbox and the mode list. Off keeps the build's chain list as before. */
export function isNetworkModeRolloutEnabled(): boolean {
  return process.env.NEXT_PUBLIC_AVANA_SANDBOX_MODE === "1"
}

function isHostedBuild(): boolean {
  return process.env.NEXT_PUBLIC_AVANA_HOSTED_BUILD === "1"
}

/**
 * Whether this build lists the Anvil mode: a developer build whose Ethereum chain view is a local Anvil chain
 * (NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID 31337 or 31338), the local stack's. Never a hosted build, never a Sepolia one.
 */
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

/**
 * Whether this build carries a deployment for a chain mode: its chain id is the one the build's
 * env gives that chain view. A chain mode without one renders read-only empty states.
 */
export function isNetworkModeDeployed(id: NetworkModeId): boolean {
  const mode = networkModeFor(id)
  if (mode.kind === "sandbox") return true
  const buildChainId = chainIds()[mode.chainKey ?? "ethereum"]
  if (id === "anvil") return LOCAL_CHAIN_IDS.has(buildChainId)
  return buildChainId === mode.chainId
}

/**
 * The chain mode the header's Sandbox | chain switch offers, and the one /onboarding opens by itself, like the Sandbox
 * notice's "Try the real testnet" (`tryTestnetMode`): Ethereum Sepolia, deployed since 3 Dec 2026. A developer build
 * on the local chain deploys only Anvil, so its switch and /onboarding fall back to Anvil (`defaultChainMode`).
 */
export const SWITCH_CHAIN_MODE: NetworkModeId = "ethereum-sepolia"

/** This build's listed chain modes that have a deployment here, SWITCH_CHAIN_MODE first. */
export function deployedChainModes(): NetworkMode[] {
  const deployed = availableNetworkModes().filter((mode) => mode.kind === "chain" && isNetworkModeDeployed(mode.id))
  return [
    ...deployed.filter((mode) => mode.id === SWITCH_CHAIN_MODE),
    ...deployed.filter((mode) => mode.id !== SWITCH_CHAIN_MODE),
  ]
}

/**
 * The chain mode a flow switches to on its own: SWITCH_CHAIN_MODE when this build deploys it, else its first deployed
 * chain mode. Null when no listed chain mode is deployed: such a flow must not switch, since an undeployed mode only
 * shows empty states and 404s its market pages.
 */
export function defaultChainMode(): NetworkModeId | null {
  return deployedChainModes()[0]?.id ?? null
}

export function isSandboxMode(id: NetworkModeId): boolean {
  return id === "sandbox"
}

/**
 * Market detail and action routes name a market of one deployment, and a receipt names a transaction on one
 * network: a switch from one of these leaves the page (a market for its product's list, a receipt for the Portfolio).
 */
/** How each chain mode's market addresses begin, as services/convex names them (`chainSlug`, convex/lib/format.ts). */
const MARKET_SLUG_PREFIXES: ReadonlyArray<readonly [string, NetworkModeId]> = [
  ["base-sepolia-", "base-sepolia"],
  ["sepolia-", "ethereum-sepolia"],
]

/** The chain mode a market address belongs to, read from its chain prefix. Null for a Sandbox market or any other. */
export function networkModeOfMarketSlug(slug: string): NetworkModeId | null {
  return MARKET_SLUG_PREFIXES.find(([prefix]) => slug.startsWith(prefix))?.[1] ?? null
}

const MODE_SCOPED_ROUTES = [
  "/actions/",
  "/borrow/assets/",
  "/borrow/collateral/",
  "/earn/assets/",
  "/loop/markets/",
  "/activity/",
]

/**
 * Where a switch to `target` leaves the user: the current page when it exists in that mode, else the Portfolio. The
 * testnet's onboarding has no Sandbox page: there it switches a visitor to the testnet (an invite link), so a switch
 * to Sandbox from it opens Trade instead, or the page would switch the tab straight back (UX10).
 */
export function networkSwitchDestination(pathname: string, target: NetworkModeId): string {
  if (pathname.startsWith("/sandbox/")) return target === "sandbox" ? pathname : "/portfolio"
  if (target === "sandbox" && (pathname === "/onboarding" || pathname.startsWith("/onboarding/"))) return "/"
  if (!MODE_SCOPED_ROUTES.some((route) => pathname.startsWith(route))) return pathname
  // A market of one deployment opens its product's list in the new mode, so the user stays where they were; an action
  // opens the page its Close goes to (a deposit's is Earn).
  const action = actionOfHref(pathname)
  if (action) return resolveActionCloseHref(action.product)
  const product = pathname.match(/^\/(earn|borrow|loop)\//)?.[1]
  return product ? `/${product}` : "/portfolio"
}
