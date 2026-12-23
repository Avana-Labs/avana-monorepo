"use client"

import { useEffect, useRef, useState } from "react"
import dynamic from "next/dynamic"
import Link from "next/link"
import { LoaderCircle } from "lucide-react"
import { cn } from "@/lib/utils"
import { primaryCtaClass, SECONDARY_CTA_CLASS } from "@/app/components/action-page/action-cta"
import { sizedLocalIconSrc } from "@/app/lib/local-asset-icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { mainButtonLook, MAIN_BUTTON_LABELS, type MainButtonState } from "@/app/lib/action-system/main-button"
import type { GasRefillPhase } from "@/app/lib/onboarding/gas-refill"
import { actionWaveSurface, playDistortionWave, WAVE_REST_CLASS } from "@/app/lib/motion/distortion-wave"

// The gas read and refill load on demand, so the wallet-balance code stays out of every page's first load.
const GasRefillProbe = dynamic(() => import("./gas-refill-probe").then((mod) => mod.GasRefillProbe), { ssr: false })
const refillGas = () => import("@/app/lib/onboarding/gas-refill").then((mod) => mod.refillGas())

/** The footer's second button, a real step back (to the picker, Cancel, Back). */
export type MainButtonSecondary = { label: string; onClick?: () => void; href?: string }

const AMBER_CLASS =
  "bg-warning text-warning-foreground hover:bg-warning/90 active:bg-warning/80 focus-visible:ring-warning/40"

/** A step's logo before its label: the DEX's mark on a white disc, so it reads on the cyan button. */
function StepIcon({ src }: { src?: string }) {
  if (!src) return null
  return (
    <span aria-hidden className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-white">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={sizedLocalIconSrc(src, 20)} alt="" width={18} height={18} className="size-[18px] object-contain" />
    </span>
  )
}

/**
 * The action itself (ready, or ready with a risk) while the wallet's ETH is too low to pay for it: the button offers
 * the testnet's gas refill first, the reason on the button ("Get gas"; "Gas tomorrow" once the day's refill is used).
 */
export function withGasStep(state: MainButtonState, low: boolean, phase: GasRefillPhase): MainButtonState {
  if (!low || (state.kind !== "ready" && state.kind !== "warning")) return state
  if (phase === "pending") return { kind: "working", label: "Getting gas…" }
  if (phase === "wait") return { kind: "blocked", reason: "Gas tomorrow" }
  if (phase === "failed") return { kind: "retry", onClick: () => void refillGas() }
  return { kind: "step", label: "Get gas", onClick: () => void refillGas() }
}

/**
 * True while a phone's sticky footer is held at the bottom of the screen with content under it. The root ends one
 * pixel above the screen's edge, so a pinned bar is never wholly inside it and a bar that just follows its card is.
 */
function usePinnedFooter(sticky: boolean) {
  const footerRef = useRef<HTMLDivElement>(null)
  const [pinned, setPinned] = useState(false)
  useEffect(() => {
    const footer = footerRef.current
    if (!sticky || !footer || typeof IntersectionObserver === "undefined") return undefined
    const observer = new IntersectionObserver(([entry]) => setPinned(entry!.isIntersecting && entry!.intersectionRatio < 1), {
      rootMargin: "0px 0px -1px 0px",
      threshold: [0, 0.5, 1],
    })
    observer.observe(footer)
    return () => observer.disconnect()
  }, [sticky])
  return { footerRef, pinned }
}

/**
 * The main button of every action form (`lib/action-system/main-button.ts`): the only place on an action card that
 * says anything. Forms pass their state; this draws it, with an optional step back beside it and, on mobile, a sticky
 * bottom bar.
 */
export function ActionMainButton({
  state,
  vars,
  secondary = null,
  sticky = false,
  framed = false,
  hold = false,
  pinPhone = false,
  className,
}: {
  state: MainButtonState
  /** Values for the label's placeholders ({symbol}, {amount}, {pct}), never translated. */
  vars?: Record<string, string | number | undefined>
  secondary?: MainButtonSecondary | null
  sticky?: boolean
  /** Keep the footer row around a lone button (the review and success footers). */
  framed?: boolean
  /** The button that sends the transaction: one click sends it and plays the wave (hold to confirm removed, Josue, 22 Dec). */
  hold?: boolean
  /**
   * With `sticky`: on a phone the bar is pinned to the screen's bottom at all times (the one pinned bottom bar of the
   * phone pages), not only once the form runs under it. The form keeps its own end clear of it.
   */
  pinPhone?: boolean
  className?: string
}) {
  const { t } = useTranslation()
  const { footerRef, pinned } = usePinnedFooter(sticky && !pinPhone)
  const [gas, setGas] = useState<{ low: boolean; phase: GasRefillPhase }>({ low: false, phase: "idle" })
  state = withGasStep(state, gas.low, gas.phase)
  const look = mainButtonLook(state)
  const fill = (key: string) =>
    Object.entries(vars ?? {}).reduce((text, [name, value]) => text.replace(`{${name}}`, value === undefined ? "" : String(value)), t(key))
  const label = look.risk ? `${fill(look.label)} · ${fill(look.risk)}` : fill(look.label)
  // A quote loading for the new amount: the button looks as it did and ignores presses until the quote is in.
  const refreshing = state.kind === "ready" && Boolean(state.refreshing)
  const href = state.kind === "ready" || state.kind === "step" || state.kind === "warning" ? state.href : undefined
  const onClick = refreshing
    ? undefined
    : state.kind === "ready" || state.kind === "step" || state.kind === "warning" || state.kind === "retry"
      ? state.onClick
      : undefined
  // A send sends the cyan wave out from the button (Josue, 22 Dec): through its card on desktop, through the whole page
  // on a phone. One click; no hold.
  const buttonRef = useRef<HTMLButtonElement>(null)
  const sendable = hold && !href && !look.disabled && !look.spinner && (state.kind === "ready" || state.kind === "warning")
  const pressed =
    sendable && onClick
      ? () => {
          void playDistortionWave(buttonRef.current, actionWaveSurface(buttonRef.current))
          onClick()
        }
      : onClick
  const primaryClassName = cn(
    primaryCtaClass({ disabled: look.disabled && !look.spinner, pending: look.spinner, className: "gap-2" }),
    look.tone === "amber" && AMBER_CLASS,
    // A gray step: the neutral look, still pressable.
    look.tone === "muted" && !look.disabled && "bg-field-bottom text-foreground hover:bg-hover active:bg-hover",
    !secondary && !sticky && !framed && className,
    // While the wallet confirms or the transaction lands, a light runs round the button (the Ask AI box's beam).
    look.spinner && "beam-border",
    // The send button rests on a still cyan light that its wave lifts (effect only, globals.css).
    sendable && onClick && WAVE_REST_CLASS,
  )
  const content = (
    <>
      {look.spinner ? <LoaderCircle aria-hidden className="size-4 animate-spin" /> : null}
      {state.kind === "step" ? <StepIcon src={state.iconSrc} /> : null}
      {label}
    </>
  )
  // A state with an href is a link, its click handler on it (a guest's Enter the testnet cancels the navigation and
  // opens the wallet connect instead: `useTransactAccessCta`).
  const primary =
    href && !look.disabled && !refreshing ? (
      <Link
        href={href}
        onClick={onClick}
        className={primaryClassName}
        data-testid="action-footer-primary"
        data-look={refreshing ? "refreshing" : state.kind}
        {...(state.kind === "step" && state.external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
      >
        {content}
      </Link>
    ) : (
      // A working button stays cyan: it ignores presses instead of taking the gray `disabled` look.
      <button
        ref={buttonRef}
        type="button"
        onClick={look.spinner ? undefined : pressed}
        disabled={look.disabled && !look.spinner}
        aria-disabled={look.spinner || refreshing || undefined}
        aria-busy={look.spinner || refreshing || undefined}
        data-beam={look.spinner ? "on" : undefined}
        className={primaryClassName}
        data-testid="action-footer-primary"
        data-look={refreshing ? "refreshing" : state.kind}
      >
        {content}
      </button>
    )
  const probe = <GasRefillProbe onChange={setGas} />
  if (!secondary && !sticky && !framed)
    return (
      <>
        {probe}
        {primary}
      </>
    )
  const pinnedToScreen = sticky && pinPhone
  return (
    <div
      ref={footerRef}
      data-pinned={pinned || pinnedToScreen || undefined}
      className={cn(
        "grid gap-3",
        secondary ? "grid-cols-2" : "grid-cols-1",
        sticky &&
          "sticky bottom-0 z-20 -mx-4 bg-background px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] md:static md:mx-0 md:bg-transparent md:p-0",
        // The line and the bar's own ground belong to a bar with content under it, never to a button that simply
        // follows its card (SPM-7). They take no room, so pinning moves nothing.
        sticky &&
          pinned &&
          "before:absolute before:inset-x-0 before:-top-3 before:h-3 before:border-t before:border-border before:bg-background md:before:hidden",
        pinnedToScreen && "max-md:fixed max-md:inset-x-0 max-md:mx-0 max-md:border-t max-md:border-border max-md:pt-3",
        className,
      )}
      data-testid="action-footer"
    >
      {!secondary ? null : secondary.href && !secondary.onClick ? (
        <Link href={secondary.href} className={SECONDARY_CTA_CLASS}>
          {t(secondary.label)}
        </Link>
      ) : (
        <button type="button" onClick={secondary.onClick} className={SECONDARY_CTA_CLASS}>
          {t(secondary.label)}
        </button>
      )}
      {probe}
      {primary}
    </div>
  )
}

export { MAIN_BUTTON_LABELS }
