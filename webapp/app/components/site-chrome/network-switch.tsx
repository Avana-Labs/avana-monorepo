"use client"

/* eslint-disable @next/next/no-img-element */
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import { availableNetworkModes, type NetworkMode, type NetworkModeId } from "@/app/lib/network-mode/modes"
import { useNetworkMenu } from "@/app/lib/network-mode/use-network-menu"
import { cn } from "@/lib/utils"
import { networkIconSrc } from "./chrome-triggers"

/**
 * The switch's chain tab. Anvil until the Sepolia deploy; then "ethereum-sepolia", a one-line change. Anvil is listed
 * only in developer builds (`NEXT_PUBLIC_AVANA_HOSTED_BUILD` is set on Vercel), so a hosted build shows its first chain
 * mode, Ethereum Sepolia, in this tab instead.
 */
export const SWITCH_CHAIN_MODE: NetworkModeId = "anvil"

/** The names the tabs show. Network names stay untranslated. */
const SHORT_LABELS: Partial<Record<NetworkModeId, string>> = { "ethereum-sepolia": "Sepolia" }

export type NetworkSwitchTab = { id: NetworkModeId; label: string; icon: string }

/**
 * The two tabs, left to right: Sandbox, then a chain mode from this build's network-mode list. The chain tab names
 * the chain mode on screen when there is one (a developer build reaches Ethereum Sepolia from the Sandbox notice),
 * so the switch always shows where the tab is; otherwise SWITCH_CHAIN_MODE, else the build's first chain mode.
 */
export function networkSwitchTabs(current: string | null = null): NetworkSwitchTab[] {
  const modes = availableNetworkModes()
  const sandbox = modes.find((mode) => mode.kind === "sandbox")
  const chain =
    modes.find((mode) => mode.kind === "chain" && mode.id === current) ??
    modes.find((mode) => mode.id === SWITCH_CHAIN_MODE) ??
    modes.find((mode) => mode.kind === "chain")
  return [sandbox, chain]
    .filter((mode): mode is NetworkMode => mode !== undefined)
    .map((mode) => ({ id: mode.id, label: SHORT_LABELS[mode.id] ?? mode.label, icon: networkIconSrc(mode.id) }))
}

/**
 * A tab: the same width and classes whatever its label and state, so switching never moves the logo, the nav or the
 * icons. The active tab takes the theme's inverse (a light fill in dark mode, a dark fill in light mode), set by
 * `aria-checked` rather than by swapping classes.
 */
const TAB_CLASS =
  "inline-flex h-full shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-[4px] px-1.5 text-[13px] leading-none text-foreground outline-none transition-colors duration-150 hover:bg-hover focus-visible:ring-2 focus-visible:ring-brand/40 aria-checked:bg-foreground aria-checked:text-background"

/**
 * Header tabs show only their logo below 1440px, where the nav needs the room in its longer languages; the label
 * stays for screen readers. Each width is fixed per breakpoint, whatever the label or the active tab.
 */
const TAB_WIDTH = { header: "w-[30px] min-[1440px]:w-[82px]", menu: "w-[82px]" } as const

/**
 * Sandbox | chain mode, as a two-tab switch in a thin rounded frame, as tall as the header's icon buttons. A pick
 * runs the in-place network switch (`useNetworkMenu().select`): the tab shows the destination at once, the page
 * stays, and the mode's notice shows when the switch lands. Nothing renders with the network-mode rollout off.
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
      className="inline-flex h-8 shrink-0 items-stretch self-center rounded-[6px] border border-foreground/20 p-0.5"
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
            className={cn(TAB_CLASS, TAB_WIDTH[variant])}
          >
            <img src={tab.icon} alt="" width={14} height={14} className="size-3.5 shrink-0 rounded-full" />
            <span className={variant === "header" ? "sr-only min-[1440px]:not-sr-only" : undefined}>{tab.label}</span>
          </button>
        )
      })}
    </div>
  )
}
