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
import { leaveOpenWalletRequest } from "@/app/lib/routers/wallet-steps"
import { cn } from "@/lib/utils"
import { useSlidingIndicator } from "@/app/components/motion/use-sliding-indicator"
import { networkIconSrc } from "./chrome-triggers"

// The chain tab's mode lives in the network-mode list, shared with onboarding and the Sandbox notice (R7).
export { SWITCH_CHAIN_MODE }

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
    .map((mode) => ({ id: mode.id, label: mode.shortLabel ?? mode.label, icon: networkIconSrc(mode.id) }))
}

/**
 * A tab: the same width and classes whatever its label and state, so switching never moves the logo, the nav or the
 * icons. The active tab is an Avana-cyan pill with white text and a white icon, filling the round track up to a
 * barely-there gap; the other tab's label is muted and brightens on hover. `aria-checked` sets the active look, so
 * both tabs share one class list.
 */
const TAB_CLASS =
  "group inline-flex h-full shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-full px-1.5 text-[13px] leading-none text-muted-foreground outline-none transition-[color,background-color] duration-150 hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand/40 aria-checked:bg-brand aria-checked:text-white aria-checked:hover:text-white group-data-[slide=ready]/switch:aria-checked:bg-transparent"

/** The Ethereum mark alone, without the coin's circle, in the tab's text colour. */
function EthereumGlyph() {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className="size-3.5 shrink-0" fill="currentColor">
      <path d="M8 1 3.6 8.2 8 10.8l4.4-2.6Z" opacity="0.85" />
      <path d="M8 11.7 3.6 9.1 8 15l4.4-5.9Z" />
    </svg>
  )
}

/** A tab's icon with no circle around it: Avana's mark for Sandbox (white on the active pill), the chain's mark. */
function TabIcon({ id, src }: { id: NetworkModeId; src: string }) {
  if (id === "sandbox" || src.includes("base")) {
    return (
      <img
        src={src}
        alt=""
        width={14}
        height={14}
        className="size-3.5 shrink-0 group-aria-checked:brightness-0 group-aria-checked:invert"
      />
    )
  }
  return <EthereumGlyph />
}

/**
 * Header tabs show only their logo below 1440px, where the nav needs the room in its longer languages; the label
 * stays for screen readers. Each width is fixed per breakpoint, whatever the label or the active tab.
 */
const TAB_WIDTH = { header: "w-[34px] min-[1440px]:w-[88px]", menu: "w-[88px]" } as const

/**
 * Sandbox | chain mode, as a two-tab switch on a round light grey track (the search field's fill and hairline border), as
 * tall as the header's icon buttons. A pick runs the in-place network switch (`useNetworkMenu().select`): the tab
 * shows the destination at once, the page stays, and the mode's notice shows when the switch lands. Nothing renders
 * with the network-mode rollout off.
 */
export function NetworkModeSwitch({ variant = "header" }: { variant?: "header" | "menu" }) {
  const { t } = useTranslation()
  const mode = useNetworkMode()
  const network = useNetworkMenu()
  // The cyan pill slides to the picked tab. Until it is placed (the server's page), the active tab paints its own pill.
  const pill = useSlidingIndicator<HTMLDivElement>(network.current)
  if (!mode) return null

  return (
    <div
      ref={pill.containerRef}
      role="radiogroup"
      aria-label={t("Network")}
      data-network-switch={variant}
      data-slide={pill.ready ? "ready" : undefined}
      className="group/switch relative inline-flex h-8 shrink-0 items-stretch self-center rounded-full border border-border bg-input p-px gap-1"
    >
      <span
        aria-hidden
        className="sliding-indicator rounded-full bg-brand"
        data-instant={pill.instant || undefined}
        style={pill.style}
      />
      {networkSwitchTabs(network.current).map((tab) => {
        const active = tab.id === network.current
        return (
          <button
            key={tab.id}
            type="button"
            role="radio"
            aria-checked={active}
            title={tab.label}
            // One Tab stop for the pair, the arrows move between them; Enter or Space switches.
            tabIndex={active ? 0 : -1}
            onKeyDown={(event) => {
              if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return
              const radios = [...event.currentTarget.parentElement!.querySelectorAll<HTMLElement>('[role="radio"]')]
              const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : -1
              event.preventDefault()
              radios[(radios.indexOf(event.currentTarget) + step + radios.length) % radios.length]?.focus()
            }}
            onClick={() => {
              if (active || network.switching) return
              // A request still on the wallet's screen stays there: the network notice says so (check 113).
              leaveOpenWalletRequest()
              network.select(tab.id)
            }}
            className={cn(TAB_CLASS, TAB_WIDTH[variant], "tap-area-y relative")}
          >
            <TabIcon id={tab.id} src={tab.icon} />
            <span className={variant === "header" ? "sr-only min-[1440px]:not-sr-only" : undefined}>{tab.label}</span>
          </button>
        )
      })}
    </div>
  )
}
