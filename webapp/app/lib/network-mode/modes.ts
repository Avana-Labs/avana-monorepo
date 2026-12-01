/**
 * Network modes: the entries of Preferences → Network. A chain mode runs on a deployment of the
 * Avana contracts (wallet, routers, services/convex); Sandbox runs every product in this browser
 * tab against a simulated $1M portfolio, with no wallet, sign-in or signature.
 *
 * The mode is tab-scoped (sessionStorage) and mirrored into a session cookie so server renders
 * read the same mode. A new tab opens on the default, Ethereum Sepolia.
 */
import { chainIds, type ChainKey } from "@/app/lib/chains"

export type NetworkModeId = "anvil" | "sandbox" | "ethereum-sepolia" | "base-sepolia"

export type NetworkMode = {
  id: NetworkModeId
  label: string
  kind: "chain" | "sandbox"
  /** Chain view a chain mode runs on (the app's Ethereum or Base chain). */
  chainKey?: ChainKey
  /** EVM chain id of a chain mode's network. Anvil uses the build's local chain id. */
  chainId?: number
}

export const NETWORK_MODE_STORAGE_KEY = "avana.network-mode"
export const NETWORK_MODE_COOKIE = "avana_network_mode"
/** The switch in progress (target, from), kept in the tab across the switch's navigation. */
export const PENDING_SWITCH_KEY = "avana.network-switch"
/** Set on <html> before first paint while a switch is arriving, so the page never flashes. */
export const SWITCH_ARRIVING_ATTRIBUTE = "data-network-switching"
export const DEFAULT_NETWORK_MODE: NetworkModeId = "ethereum-sepolia"

export const ETHEREUM_SEPOLIA_CHAIN_ID = 11155111
export const BASE_SEPOLIA_CHAIN_ID = 84532

const LOCAL_CHAIN_IDS = new Set([31337, 31338])

const MODES: Readonly<Record<NetworkModeId, NetworkMode>> = {
  anvil: { id: "anvil", label: "Anvil", kind: "chain", chainKey: "ethereum" },
  sandbox: { id: "sandbox", label: "Sandbox", kind: "sandbox" },
  "ethereum-sepolia": {
    id: "ethereum-sepolia",
    label: "Ethereum Sepolia",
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

/** The modes this build lists, in menu order. */
export function availableNetworkModes(): readonly NetworkMode[] {
  const ids: NetworkModeId[] = isHostedBuild()
    ? ["ethereum-sepolia", "base-sepolia", "sandbox"]
    : ["anvil", "sandbox", "ethereum-sepolia", "base-sepolia"]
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

export function isSandboxMode(id: NetworkModeId): boolean {
  return id === "sandbox"
}

/** The headline the switch shows while the destination's Dashboard loads. */
export function switchHeadline(id: NetworkModeId): string {
  return id === "sandbox" ? "Opening Sandbox…" : `Switching to ${networkModeFor(id).label}…`
}
