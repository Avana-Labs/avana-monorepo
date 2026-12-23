"use client"

import { useNetworkMode } from "@/app/lib/network-mode/client"
import type { NetworkModeId } from "@/app/lib/network-mode/modes"
import styles from "./network-badge.module.css"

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
      className={[styles.badge, size === "compact" ? styles.compact : "", iconOnPhone ? "" : styles.noPhoneIcon]
        .filter(Boolean)
        .join(" ")}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- tiny local icon at a fixed box */}
      <img
        src="/asset-icons/w64/network.webp"
        alt=""
        aria-hidden="true"
        width={14}
        height={14}
        className={styles.icon}
      />
      <span>{label}</span>
      <span aria-hidden="true" className={`${styles.sparkle} ${styles.sparkleOne}`}>
        ✦
      </span>
      <span aria-hidden="true" className={`${styles.sparkle} ${styles.sparkleTwo}`}>
        ✧
      </span>
      <span aria-hidden="true" className={`${styles.sparkle} ${styles.sparkleThree}`}>
        ✦
      </span>
    </span>
  )
}
