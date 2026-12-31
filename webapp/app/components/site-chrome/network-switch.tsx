"use client"

/* eslint-disable @next/next/no-img-element */
import { useEffect, useState } from "react"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import {
  availableNetworkModes,
  deployedChainModes,
  SWITCH_CHAIN_MODE,
  type NetworkMode,
  type NetworkModeId,
} from "@/app/lib/network-mode/modes"
import { requestOnboardingAfterSwitch } from "@/app/lib/network-mode/onboarding-after-switch"
import { useNetworkMenu } from "@/app/lib/network-mode/use-network-menu"
import { leaveOpenWalletRequest } from "@/app/lib/routers/wallet-steps"
import { cn } from "@/lib/utils"
import { useSlidingIndicator } from "@/app/components/motion/use-sliding-indicator"
import { networkIconSrc } from "./chrome-triggers"

export { SWITCH_CHAIN_MODE }

export type NetworkSwitchTab = { id: NetworkModeId; label: string; icon: string }

/** Otherwise it offers the chain mode this build deploys (SWITCH_CHAIN_MODE first: Ethereum Sepolia; Anvil only in a developer build on the local chain, the one build that lists it); a build that deploys none falls back to SWITCH_CHAIN_MODE (Sepolia). */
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

/** A tab: the same width and classes whatever its label and state, so switching never moves the logo, the nav or the icons. */
const TAB_CLASS =
  "group inline-flex h-full shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-full px-1.5 text-[13px] leading-none text-muted-foreground outline-none transition-[color,background-color] duration-150 hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand/40 aria-checked:bg-brand aria-checked:text-white aria-checked:hover:text-white group-data-[slide=ready]/switch:aria-checked:bg-transparent"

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
        className={cn(
          "size-3.5 shrink-0 group-aria-checked:brightness-0 group-aria-checked:invert",
          // Avana's mark is black: on the dark track it is drawn white, as on the active pill.
          id === "sandbox" && "dark:invert",
        )}
      />
    )
  }
  return <EthereumGlyph />
}

const TAB_WIDTH = { header: "w-[34px] min-[1440px]:w-[88px]", menu: "w-[88px]" } as const

/** The network the viewer has picked (or is switching to), and a pick that waits for a switch under way: the header's switch and the globe's Network tab share it, so they always agree. */
export function useNetworkModePick() {
  const network = useNetworkMenu()
  // A press while a switch is still loading waits for it to land, then runs: the last press wins.
  const [next, setNext] = useState<NetworkModeId | null>(null)
  const shown = next ?? network.current
  const { current, select, switching } = network
  useEffect(() => {
    if (!next || switching) return
    setNext(null)
    if (next !== current) select(next)
  }, [current, next, select, switching])
  const pick = (id: NetworkModeId) => {
    if (id === shown) return
    leaveOpenWalletRequest()
    if (!switching) return select(id)
    // The switch under way opens a chain's onboarding only if the viewer stays on that chain.
    requestOnboardingAfterSwitch(id === "sandbox" ? null : id)
    setNext(id === current ? null : id)
  }
  return { current: network.current, shown, pick }
}

/** Sandbox | chain mode, as a two-tab switch on a round light grey track (the search field's fill and hairline border), as tall as the header's icon buttons. */
export function NetworkModeSwitch({ variant = "header" }: { variant?: "header" | "menu" }) {
  const { t } = useTranslation()
  const mode = useNetworkMode()
  const { current: networkCurrent, shown, pick } = useNetworkModePick()
  const pill = useSlidingIndicator<HTMLDivElement>(shown)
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
      {networkSwitchTabs(networkCurrent).map((tab) => {
        const active = tab.id === shown
        return (
          <button
            key={tab.id}
            type="button"
            role="radio"
            aria-checked={active}
            title={tab.label}
            tabIndex={active ? 0 : -1}
            onKeyDown={(event) => {
              if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return
              const radios = [...event.currentTarget.parentElement!.querySelectorAll<HTMLElement>('[role="radio"]')]
              const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : -1
              event.preventDefault()
              radios[(radios.indexOf(event.currentTarget) + step + radios.length) % radios.length]?.focus()
            }}
            onClick={() => pick(tab.id)}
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
