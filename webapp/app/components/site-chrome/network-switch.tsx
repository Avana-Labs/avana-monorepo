"use client"

/* eslint-disable @next/next/no-img-element */
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import {
  availableNetworkModes,
  deployedChainModes,
  SWITCH_CHAIN_MODE,
  type NetworkMode,
  type NetworkModeId,
} from "@/app/lib/network-mode/modes"
import { useNetworkMenu } from "@/app/lib/network-mode/use-network-menu"
import { cn } from "@/lib/utils"
import { networkIconSrc } from "./chrome-triggers"

// The chain tab's mode lives in the network-mode list, shared with onboarding and the Sandbox notice (R7).
export { SWITCH_CHAIN_MODE }

/** The names the tabs show. Network names stay untranslated. */
const SHORT_LABELS: Partial<Record<NetworkModeId, string>> = { "ethereum-sepolia": "Sepolia" }

export type NetworkSwitchTab = { id: NetworkModeId; label: string; icon: string }

/**
 * The two tabs, left to right: Sandbox, then a chain mode from this build's network-mode list. The chain tab names
 * the chain mode on screen when there is one, so the switch always shows where the tab is. Otherwise it offers the
 * chain mode this build deploys (SWITCH_CHAIN_MODE first: Ethereum Sepolia; Anvil only in a developer build on the
 * local chain, the one build that lists it); a build that deploys none falls back to SWITCH_CHAIN_MODE (Sepolia).
 */
export function networkSwitchTabs(current: string | null = null): NetworkSwitchTab[] {
  const modes = availableNetworkModes()
  const sandbox = modes.find((mode) => mode.kind === "sandbox")
  const chain =
    modes.find((mode) => mode.kind === "chain" && mode.id === current) ??
    deployedChainModes()[0] ??
    modes.find((mode) => mode.id === SWITCH_CHAIN_MODE) ??
    modes.find((mode) => mode.kind === "chain")
  return [sandbox, chain]
    .filter((mode): mode is NetworkMode => mode !== undefined)
    .map((mode) => ({ id: mode.id, label: SHORT_LABELS[mode.id] ?? mode.label, icon: networkIconSrc(mode.id) }))
}

/**
 * A tab: the same width and classes whatever its label and state, so switching never moves the logo, the nav or the
 * icons. The active tab is a raised pill on the grey track: white with a soft shadow in light mode, the raised
 * surface in dark mode (the page background there is darker than the track). Its label is the foreground colour, the
 * other tab's is muted and brightens on hover; a hover fill would look like the dark-mode pill. `aria-checked` sets
 * the active look, so both tabs share one class list.
 */
const TAB_CLASS =
  "inline-flex h-full shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-[4px] px-1.5 text-[13px] leading-none text-muted-foreground outline-none transition-[color,background-color,box-shadow] duration-150 hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand/40 aria-checked:bg-background aria-checked:text-foreground aria-checked:shadow-elev-1 dark:aria-checked:bg-surface-raised"

/**
 * Header tabs show only their logo below 1440px, where the nav needs the room in its longer languages; the label
 * stays for screen readers. Each width is fixed per breakpoint, whatever the label or the active tab.
 */
const TAB_WIDTH = { header: "w-[30px] min-[1440px]:w-[82px]", menu: "w-[82px]" } as const

/**
 * Sandbox | chain mode, as a two-tab switch on a light grey track (the search field's fill and hairline border), as
 * tall as the header's icon buttons. A pick runs the in-place network switch (`useNetworkMenu().select`): the tab
 * shows the destination at once, the page stays, and the mode's notice shows when the switch lands. Nothing renders
 * with the network-mode rollout off.
 */
export function NetworkModeSwitch({ variant = "header" }: { variant?: "header" | "menu" }) {
  const { t } = useTranslation()
  const mode = useNetworkMode()
  const network = useNetworkMenu()
  if (!mode) return null

  return (
    <div
      role="radiogroup"
      aria-label={t("Network")}
      data-network-switch={variant}
      className="inline-flex h-8 shrink-0 items-stretch self-center rounded-[6px] border border-border bg-input p-0.5"
    >
      {networkSwitchTabs(network.current).map((tab) => {
        const active = tab.id === network.current
        return (
          <button
            key={tab.id}
            type="button"
            role="radio"
            aria-checked={active}
            title={tab.label}
            onClick={() => {
              if (active || network.switching) return
              network.select(tab.id)
            }}
            className={cn(TAB_CLASS, TAB_WIDTH[variant], "tap-area-y relative")}
          >
            <img src={tab.icon} alt="" width={14} height={14} className="size-3.5 shrink-0 rounded-full" />
            <span className={variant === "header" ? "sr-only min-[1440px]:not-sr-only" : undefined}>{tab.label}</span>
          </button>
        )
      })}
    </div>
  )
}
