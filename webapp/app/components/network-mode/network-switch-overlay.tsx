"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { usePathname } from "next/navigation"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useMediaQuery } from "@/app/lib/use-media-query"
import {
  clearPendingSwitch,
  readPendingSwitch,
  retryNetworkSwitch,
  switchNetworkMode,
  useNetworkMode,
  useSwitchInFlight,
  type PendingSwitch,
} from "@/app/lib/network-mode/client"
import { onNetworkDashboardReady } from "@/app/lib/network-mode/dashboard-ready"
import { networkModeFor, switchHeadline, type NetworkModeId } from "@/app/lib/network-mode/modes"
import { SANDBOX_FAILURE_EVENT, hasSavedSandboxSession } from "@/app/lib/sandbox-mode/session-signals"
import { ProgressRail, ThinkingSteps } from "./thinking-steps"
import { SWITCH_ARRIVING_ATTRIBUTE } from "@/app/lib/network-mode/modes"
import { SandboxNotice } from "./sandbox-notice"

/** The Sandbox onboarding's funding steps (a fresh tab funds a new $1M portfolio). */
export const CLAIM_STEPS = [
  "Minting your practice funds",
  "Opening LP & lending positions",
  "Building your multiply loops",
  "Finalizing your sandbox",
] as const

const RESTORE_STEPS = ["Restoring your practice portfolio", "Loading markets", "Opening your Dashboard"] as const

function chainSteps(label: string) {
  return [`Connecting to ${label}`, "Loading markets", "Reading your wallet", "Opening your Dashboard"]
}

/** After this long the switch offers Retry and a way back; it keeps waiting meanwhile. */
const SLOW_AFTER_MS = 20_000

type Phase = "idle" | "switching" | "slow" | "failed" | "done"

function stepsFor(target: NetworkModeId, fresh: boolean): readonly string[] {
  if (target === "sandbox") return fresh ? CLAIM_STEPS : RESTORE_STEPS
  return chainSteps(networkModeFor(target).label)
}

/**
 * Full-screen switch progress: "Opening Sandbox…" / "Switching to Ethereum Sepolia…". It covers
 * the page from the pick until the destination's Dashboard reports ready; in Sandbox the Sandbox
 * notice then stays on screen. Slow loads and failures offer Retry and a way back.
 */
export function NetworkSwitchOverlay() {
  const mode = useNetworkMode()
  const pathname = usePathname()
  const leavingTo = useSwitchInFlight()
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)")
  const { t } = useTranslation()
  const [arriving, setArriving] = useState<PendingSwitch | null>(null)
  const [fresh, setFresh] = useState(false)
  const [phase, setPhase] = useState<Phase>("idle")
  const [ready, setReady] = useState(false)
  const [done, setDone] = useState(0)
  const [checked, setChecked] = useState(false)
  const dialogRef = useRef<HTMLDivElement>(null)

  // On load: a switch that navigated here continues until this Dashboard is ready.
  useEffect(() => {
    if (!mode) return
    const pending = readPendingSwitch()
    if (pending && pending.target === mode && pathname === "/dashboard") {
      setFresh(mode === "sandbox" && !hasSavedSandboxSession())
      setArriving(pending)
      setPhase("switching")
    } else {
      if (pending) clearPendingSwitch()
    }
    setChecked(true)
    // Once per page load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode])

  useEffect(() => {
    if (phase !== "switching" && phase !== "slow") return
    const off = onNetworkDashboardReady(() => setReady(true))
    const slow = window.setTimeout(() => setPhase((value) => (value === "switching" ? "slow" : value)), SLOW_AFTER_MS)
    const onFailure = () => setPhase("failed")
    window.addEventListener(SANDBOX_FAILURE_EVENT, onFailure)
    return () => {
      off()
      window.clearTimeout(slow)
      window.removeEventListener(SANDBOX_FAILURE_EVENT, onFailure)
    }
  }, [phase])

  const target = arriving?.target ?? leavingTo
  const visible = Boolean(target) && (leavingTo !== null || phase === "switching" || phase === "slow" || phase === "failed")

  // The head script covers an arriving switch's page before it paints; lift the cover once this
  // overlay is up (or once this load turns out not to continue a switch), never before.
  useEffect(() => {
    if (!checked) return
    if (visible || phase === "idle" || phase === "done") {
      document.documentElement.removeAttribute(SWITCH_ARRIVING_ATTRIBUTE)
    }
  }, [checked, phase, visible])

  useEffect(() => {
    if (!visible) return
    dialogRef.current?.focus()
    const previous = document.body.style.overflow
    document.body.style.overflow = "hidden"
    return () => {
      document.body.style.overflow = previous
    }
  }, [visible])

  const onComplete = useCallback(() => {
    if (!arriving) return
    clearPendingSwitch()
    setPhase("done")
  }, [arriving])

  // Sandbox: the notice stays up on every page for as long as the tab is in Sandbox.
  if (!visible || !target) return mode === "sandbox" ? <SandboxNotice /> : null

  const steps = stepsFor(target, leavingTo ? !hasSavedSandboxSession() : fresh)
  const pct = Math.min(100, 8 + (done / steps.length) * 92)
  const back = arriving?.from && arriving.from !== target ? arriving.from : null

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={t(switchHeadline(target))}
      tabIndex={-1}
      className="fixed inset-0 z-[200] flex items-start justify-center overflow-y-auto bg-background px-6 pt-[14vh] outline-none"
    >
      <div className="w-full max-w-[640px]" aria-live="polite">
        <div className="mb-9 sm:mb-11">
          <ProgressRail pct={pct} reducedMotion={reducedMotion} />
        </div>
        {phase === "failed" ? (
          <>
            <h2 className="text-balance text-[clamp(1.4rem,2.3vw,1.75rem)] font-medium leading-[1.16] tracking-[-0.03em]">
              <span className="text-muted-foreground">{t("Something went wrong.")}</span>
              <br />
              <span className="text-foreground">{t(switchHeadline(target))}</span>
            </h2>
            <SwitchRecovery back={back} />
          </>
        ) : (
          <>
            <ThinkingSteps
              muted="Hang tight."
              active={switchHeadline(target)}
              steps={steps}
              ready={ready && leavingTo === null}
              reducedMotion={reducedMotion}
              onProgress={setDone}
              onComplete={onComplete}
            />
            {phase === "slow" ? (
              <>
                <p className="mt-8 text-sm text-muted-foreground">{t("This is taking longer than expected.")}</p>
                <SwitchRecovery back={back} />
              </>
            ) : null}
          </>
        )}
      </div>
    </div>
  )
}

function SwitchRecovery({ back }: { back: NetworkModeId | null }) {
  const { t } = useTranslation()
  return (
    <div className="mt-6 flex flex-wrap items-center gap-3">
      <button
        type="button"
        onClick={retryNetworkSwitch}
        className="inline-flex h-11 items-center rounded-full bg-foreground px-5 text-sm font-medium text-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/50"
      >
        {t("Retry")}
      </button>
      {back ? (
        <button
          type="button"
          onClick={() => {
            clearPendingSwitch()
            switchNetworkMode(back)
          }}
          className="inline-flex h-11 items-center rounded-full border border-border px-5 text-sm font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/50"
        >
          {t(`Back to ${networkModeFor(back).label}`)}
        </button>
      ) : null}
    </div>
  )
}
