"use client"

import { useNetworkMode } from "@/app/lib/network-mode/client"
import type { NetworkModeId } from "@/app/lib/network-mode/modes"
import { localIconSrc } from "@/app/lib/local-asset-icons"

const MODE_BADGE: Record<NetworkModeId, string> = {
  anvil: "Local",
  sandbox: "Sandbox",
  "ethereum-sepolia": "Sepolia",
  "base-sepolia": "Base Sepolia",
}

/**
 * The network the app runs on ("Local", "Sepolia"), from NEXT_PUBLIC_AVANA_NETWORK_LABEL.
 * Unset on the production networks, where nothing is shown.
 */
export function networkBadgeLabel(): string | null {
  const label = process.env.NEXT_PUBLIC_AVANA_NETWORK_LABEL?.trim()
  return label ? label : null
}

/** The badge text of this page: the selected network mode's, or the build's label with modes off. */
export function useNetworkBadgeLabel(): string | null {
  const mode = useNetworkMode()
  return mode ? MODE_BADGE[mode] : networkBadgeLabel()
}

/**
 * Small indicator of the network: its icon (a fixed w64 WebP variant so this stays import-free)
 * plus the label. Renders nothing when no network label is set.
 */
export function NetworkBadge({
  label: labelOverride,
  size = "default",
  iconOnPhone = true,
}: {
  label?: string | null
  size?: "default" | "compact"
  /** False drops the icon below 640px, where a tight row (the Trade card's tabs) needs the room. */
  iconOnPhone?: boolean
}) {
  const modeLabel = useNetworkBadgeLabel()
  const label = labelOverride === undefined ? modeLabel : labelOverride
  if (!label) return null
  return (
    <span
      className={["network-badge", size === "compact" ? "network-badge-compact" : "", iconOnPhone ? "" : "network-badge-no-phone-icon"]
        .filter(Boolean)
        .join(" ")}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- tiny local icon at a fixed box */}
      <img
        src={localIconSrc("/asset-icons/network.png")}
        alt=""
        aria-hidden="true"
        width={14}
        height={14}
        className="network-badge-icon"
      />
      <span>{label}</span>
      <span aria-hidden="true" className="network-badge-sparkle network-badge-sparkle-one">
        ✦
      </span>
      <span aria-hidden="true" className="network-badge-sparkle network-badge-sparkle-two">
        ✧
      </span>
      <span aria-hidden="true" className="network-badge-sparkle network-badge-sparkle-three">
        ✦
      </span>
    </span>
  )
}
