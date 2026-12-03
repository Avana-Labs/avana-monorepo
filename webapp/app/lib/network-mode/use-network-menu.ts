"use client"

import { enabledChainKeys, walletChainName } from "@/app/lib/chains"
import { setActiveChainKey, useActiveChainKey } from "@/app/lib/web3/active-chain"
import { useNetworkMode, useNetworkSwitch } from "./client"
import { availableNetworkModes, type NetworkModeId } from "./modes"
import { useSwitchNetworkMode } from "./use-switch-network-mode"

export type NetworkMenuOption = {
  code: string
  label: string
  unavailable: boolean
  /** A practice mode shows a short hint under its label. */
  hint?: string
}

const LEGACY_OPTIONS: readonly NetworkMenuOption[] = [
  { code: "Ethereum", label: "Ethereum", unavailable: false },
  { code: "Avalanche", label: "Avalanche", unavailable: true },
  { code: "Base", label: "Base", unavailable: false },
  { code: "Arbitrum", label: "Arbitrum", unavailable: true },
  { code: "Robinhood", label: "Robinhood", unavailable: true },
]

/**
 * The Network list both menus render (desktop Preferences and the mobile menu), and the one
 * handler they call. With the rollout flag on it lists this build's modes and switches in place
 * through `useSwitchNetworkMode`; off, it keeps the build's chain list. A pick shows as current at
 * once, and the list waits while that switch loads.
 */
export function useNetworkMenu(): {
  options: readonly NetworkMenuOption[]
  current: string
  switching: boolean
  select: (code: string) => void
} {
  const mode = useNetworkMode()
  const pending = useNetworkSwitch()
  const { switchTo } = useSwitchNetworkMode()
  const activeChain = useActiveChainKey()

  if (mode) {
    const options = availableNetworkModes().map((entry) => ({
      code: entry.id,
      label: entry.label,
      unavailable: false,
      ...(entry.kind === "sandbox" ? { hint: "Practice with simulated funds" } : {}),
    }))
    return {
      options,
      current: pending?.target ?? mode,
      switching: pending?.phase === "loading",
      select: (code) => switchTo(code as NetworkModeId),
    }
  }

  const liveNetworks = enabledChainKeys().map(walletChainName)
  const options =
    liveNetworks.length === 1
      ? liveNetworks.map((name) => ({ code: name, label: name, unavailable: false }))
      : LEGACY_OPTIONS.map((option) => ({ ...option, unavailable: option.unavailable || !liveNetworks.includes(option.code) }))
  return {
    options,
    current: walletChainName(activeChain),
    switching: false,
    select: (code) => {
      const key = enabledChainKeys().find((k) => walletChainName(k) === code)
      if (key) setActiveChainKey(key)
    },
  }
}

export function networkMenuLabel(options: readonly NetworkMenuOption[], code: string): string {
  return options.find((option) => option.code === code)?.label ?? code
}
