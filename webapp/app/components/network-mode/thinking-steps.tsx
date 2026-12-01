"use client"

import { useEffect, useState } from "react"
import { Check, LoaderCircle } from "@/app/components/icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import styles from "./thinking-steps.module.css"

/** Stagger between two steps while the destination is still loading (the Sandbox onboarding pace). */
export const STEP_STAGGER_MS = 950
/** Stagger once the destination is ready: the remaining steps finish quickly. */
const READY_STAGGER_MS = 160

/** Headline of the switch: a muted lead-in over the active line. */
export function Headline({ muted, active }: { muted?: string; active: string }) {
  return (
    <h2 className="max-w-[560px] text-balance text-[clamp(1.4rem,2.3vw,1.75rem)] font-medium leading-[1.16] tracking-[-0.03em]">
      {muted ? (
        <>
          <span className="text-muted-foreground">{muted}</span>
          <br />
        </>
      ) : null}
      <span className="text-foreground">{active}</span>
    </h2>
  )
}

/** Full-width progress rail; it fills as the steps complete. */
export function ProgressRail({ pct, reducedMotion }: { pct: number; reducedMotion: boolean }) {
  return (
    <div
      className="h-1 w-full overflow-hidden rounded-full bg-muted"
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pct)}
    >
      <div
        className={`h-full rounded-full bg-brand ${reducedMotion ? "" : "transition-[width] duration-700 ease-out"}`}
        style={{ width: `${pct}%` }}
      />
    </div>
  )
}

/**
 * Staged checklist: each step completes in turn. Steps tick on the onboarding pace until the
 * destination is `ready`, then the rest finish quickly and `onComplete` fires. The last step
 * waits for `ready`, so the list never claims done before the Dashboard is.
 */
export function ThinkingSteps({
  muted,
  active,
  steps,
  ready,
  reducedMotion,
  onProgress,
  onComplete,
}: {
  muted?: string
  active: string
  steps: readonly string[]
  ready: boolean
  reducedMotion: boolean
  onProgress?: (done: number) => void
  onComplete?: () => void
}) {
  const { t } = useTranslation()
  const [done, setDone] = useState(0)

  useEffect(() => {
    if (done >= steps.length) return
    if (!ready && done >= steps.length - 1) return
    if (ready && reducedMotion) {
      setDone(steps.length)
      return
    }
    const timer = window.setTimeout(() => setDone((value) => value + 1), ready ? READY_STAGGER_MS : STEP_STAGGER_MS)
    return () => window.clearTimeout(timer)
  }, [done, ready, reducedMotion, steps.length])

  useEffect(() => {
    onProgress?.(done)
    if (done >= steps.length) onComplete?.()
  }, [done, onComplete, onProgress, steps.length])

  return (
    <>
      <Headline muted={muted ? t(muted) : undefined} active={t(active)} />
      <ul className="mt-8 max-w-[420px] space-y-3.5">
        {steps.map((label, i) => {
          const state = i < done ? "done" : i === done ? "active" : "pending"
          return (
            <li
              key={label}
              className={`flex items-center gap-3 text-[15px] ${reducedMotion ? "" : "transition-opacity duration-300"} ${
                state === "pending" ? "opacity-[0.45]" : "opacity-100"
              }`}
            >
              {state === "done" ? (
                <span className={reducedMotion ? undefined : styles.reveal}>
                  <Check className="size-[18px] text-emerald-500" strokeWidth={2.75} />
                </span>
              ) : (
                <LoaderCircle
                  className={`size-[18px] ${
                    state === "active" ? `${reducedMotion ? "" : "animate-spin"} text-brand` : "text-muted-foreground/40"
                  }`}
                />
              )}
              <span className={state === "pending" ? "text-muted-foreground" : "text-foreground"}>{t(label)}</span>
            </li>
          )
        })}
      </ul>
    </>
  )
}
