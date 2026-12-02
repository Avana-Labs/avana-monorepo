"use client"

import { useEffect, useRef, useState } from "react"
import { cn } from "@/lib/utils"
import { LoaderCircle } from "@/app/components/icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import {
  finishNetworkSwitch,
  setNetworkSwitchPhase,
  useNetworkMode,
  useNetworkSwitch,
  type NetworkSwitch,
} from "@/app/lib/network-mode/client"
import { networkModeFor } from "@/app/lib/network-mode/modes"
import { SANDBOX_FAILURE_EVENT } from "@/app/lib/sandbox-mode/session-signals"
import { showNetworkNotice } from "./network-notice"

/** After this long the switch banner offers Retry and a way back; the switch keeps waiting meanwhile. */
export const NETWORK_SWITCH_SLOW_MS = 20_000
/** A switch that lands sooner than this never shows its status line next to the wallet pill. */
const STATUS_DELAY_MS = 200

/** The compact status a switch shows while it loads. */
export function networkSwitchStatusText(pending: NetworkSwitch, t: (key: string) => string): string {
  if (pending.funding) return t("Funding your Sandbox…")
  return t("Switching to {network}…").replace("{network}", networkModeFor(pending.target).label)
}

/** The tab's Sandbox engine, booted (or failed). */
async function sandboxEngineReady(): Promise<void> {
  const reads = await import("@/app/lib/sandbox-mode/reads")
  await reads.getSandboxEngine()
}

/**
 * The network switch's progress, landing and notice. The page stays in place: a slim brand line
 * runs along the top of the viewport and a short status sits under the wallet pill ("Switching to
 * Base Sepolia…", or "Funding your Sandbox…" on a tab's first Sandbox visit) while the sections
 * below show their own loading states. The switch lands once the server render for the new mode is
 * on screen and, in Sandbox, the tab's engine is up; the mode's notice (`NetworkNoticeSlot`, under the
 * header) then shows again. Each page load shows it too.
 */
export function NetworkSwitchStatus() {
  const mode = useNetworkMode()
  const pending = useNetworkSwitch()
  const { t } = useTranslation()
  const target = pending?.target ?? null
  const failed = pending?.phase === "failed"
  const startedAt = pending?.startedAt ?? 0
  const arrived = target !== null && mode === target

  // Landing: the new mode is on screen (and the Sandbox engine is up).
  useEffect(() => {
    if (!target || failed || !arrived) return
    let cancelled = false
    const land = () => {
      if (cancelled) return
      finishNetworkSwitch()
      showNetworkNotice()
    }
    if (target !== "sandbox") {
      land()
      return
    }
    sandboxEngineReady().then(land, () => {
      if (!cancelled) setNetworkSwitchPhase("failed")
    })
    return () => {
      cancelled = true
    }
  }, [arrived, failed, startedAt, target])

  // Slow after 20 seconds; a Sandbox that fails to start fails the switch.
  useEffect(() => {
    if (!target || failed) return
    const slow = window.setTimeout(
      () => setNetworkSwitchPhase("slow"),
      Math.max(0, startedAt + NETWORK_SWITCH_SLOW_MS - Date.now()),
    )
    const onFailure = () => setNetworkSwitchPhase("failed")
    if (target === "sandbox") window.addEventListener(SANDBOX_FAILURE_EVENT, onFailure)
    return () => {
      window.clearTimeout(slow)
      window.removeEventListener(SANDBOX_FAILURE_EVENT, onFailure)
    }
  }, [failed, startedAt, target])

  return (
    <>
      <NetworkSwitchProgress loading={target !== null && !failed} arrived={arrived} />
      {pending && !failed ? <NetworkSwitchStatusLine text={networkSwitchStatusText(pending, t)} /> : null}
    </>
  )
}

/**
 * Slim brand line at the top of the viewport (the page-loading bar's look): it starts at once,
 * moves on when the new server render arrives, creeps while the Sandbox engine starts, and fills
 * and fades when the switch lands.
 */
function NetworkSwitchProgress({ loading, arrived }: { loading: boolean; arrived: boolean }) {
  const [shown, setShown] = useState(false)
  const [started, setStarted] = useState(false)
  const wasLoading = useRef(false)

  useEffect(() => {
    if (loading) {
      wasLoading.current = true
      setShown(true)
      // One frame at the start position, so the first step animates.
      const frame = window.requestAnimationFrame(() => setStarted(true))
      return () => window.cancelAnimationFrame(frame)
    }
    if (!wasLoading.current) return
    wasLoading.current = false
    const timer = window.setTimeout(() => {
      setShown(false)
      setStarted(false)
    }, 450)
    return () => window.clearTimeout(timer)
  }, [loading])

  const progress = !loading ? 100 : !started ? 8 : arrived ? 90 : 40
  // Waiting on the Sandbox engine, the line creeps instead of stopping.
  const duration = loading && arrived ? 8000 : 500

  return (
    <div
      data-testid="network-switch-progress"
      className={cn(
        "pointer-events-none fixed inset-x-0 top-0 z-[80] h-[3px] overflow-hidden bg-[hsl(var(--brand)/0.12)] transition-opacity duration-200",
        shown ? "opacity-100" : "opacity-0",
      )}
      aria-hidden="true"
    >
      <div
        className="absolute inset-y-0 left-0 w-full origin-left bg-[hsl(var(--brand))] shadow-[0_0_10px_hsl(var(--brand)/0.35)] transition-transform ease-out motion-reduce:transition-none"
        style={{ transform: `scaleX(${shown ? progress / 100 : 0})`, transitionDuration: `${duration}ms` }}
      >
        <div className="loading-progress-head absolute inset-y-0 right-0 w-14" />
      </div>
    </div>
  )
}

/** The switch's status under the wallet pill, after a short delay so a quick switch never flashes it. */
function NetworkSwitchStatusLine({ text }: { text: string }) {
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    const timer = window.setTimeout(() => setVisible(true), STATUS_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [])
  return (
    <div
      role="status"
      data-testid="network-switch-status"
      className={cn(
        "pointer-events-none fixed right-4 top-[64px] z-[150] flex items-center gap-2 rounded-full border border-border bg-background/95 px-3 py-1.5 text-[12px] font-medium text-foreground shadow-sm backdrop-blur transition-opacity duration-200 sm:right-6 dark:border-white/12 dark:bg-[#1a1a1a]/95",
        visible ? "opacity-100" : "opacity-0",
      )}
    >
      <LoaderCircle className="size-3.5 animate-spin text-brand motion-reduce:animate-none" />
      <span>{text}</span>
    </div>
  )
}
