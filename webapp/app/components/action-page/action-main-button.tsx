"use client"

import { useContext, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { LoaderCircle } from "lucide-react"
import { cn } from "@/lib/utils"
import { PhonePinnedButtonContext } from "@/app/components/action-page/phone-pinned-button"
import { primaryCtaClass, SECONDARY_CTA_CLASS } from "@/app/components/action-page/action-cta"
import { localIconSrc } from "@/app/lib/local-asset-icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { mainButtonLook, MAIN_BUTTON_LABELS, type MainButtonState } from "@/app/lib/action-system/main-button"
import { actionWaveSurface, playDistortionWave } from "@/app/lib/motion/distortion-wave"

export type MainButtonSecondary = { label: string; onClick?: () => void; href?: string }

const AMBER_CLASS =
  "bg-warning text-warning-foreground hover:bg-warning/90 active:bg-warning/80 focus-visible:ring-warning/40"

function StepIcon({ src }: { src?: string }) {
  if (!src) return null
  return (
    <span aria-hidden className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-white">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={localIconSrc(src)} alt="" width={18} height={18} className="size-[18px] object-contain" />
    </span>
  )
}

/** The root ends one pixel above the screen's edge, so a pinned bar is never wholly inside it and a bar that just follows its card is. */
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

export function ActionMainButton({
  state,
  vars,
  secondary = null,
  sticky: stickyProp = false,
  framed = false,
  hold = false,
  className,
}: {
  state: MainButtonState
  /** Values for the label's placeholders ({symbol}, {amount}, {pct}), never translated. */
  vars?: Record<string, string | number | undefined>
  secondary?: MainButtonSecondary | null
  sticky?: boolean
  /** Keep the footer row around a lone button (the review and success footers). */
  framed?: boolean
  hold?: boolean
  className?: string
}) {
  const { t } = useTranslation()
  const pinnedToScreen = useContext(PhonePinnedButtonContext)
  const sticky = stickyProp || pinnedToScreen
  const { footerRef, pinned } = usePinnedFooter(sticky && !pinnedToScreen)
  const look = mainButtonLook(state)
  const fill = (key: string) =>
    Object.entries(vars ?? {}).reduce((text, [name, value]) => text.replace(`{${name}}`, value === undefined ? "" : String(value)), t(key))
  const label = look.risk ? `${fill(look.label)} · ${fill(look.risk)}` : fill(look.label)
  const refreshing = state.kind === "ready" && Boolean(state.refreshing)
  const href = state.kind === "ready" || state.kind === "step" || state.kind === "warning" ? state.href : undefined
  const onClick = refreshing
    ? undefined
    : state.kind === "ready" || state.kind === "step" || state.kind === "warning" || state.kind === "retry"
      ? state.onClick
      : undefined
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
    look.tone === "muted" && !look.disabled && "bg-field-bottom text-foreground hover:bg-hover active:bg-hover",
    !secondary && !sticky && !framed && className,
    // While the wallet confirms or the transaction lands, a light runs round the button (the Ask AI box's beam).
    look.spinner && "beam-border",
  )
  const content = (
    <>
      {look.spinner ? <LoaderCircle aria-hidden className="size-4 animate-spin" /> : null}
      {state.kind === "step" ? <StepIcon src={state.iconSrc} /> : null}
      {label}
    </>
  )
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
  if (!secondary && !sticky && !framed)
    return primary
  return (
    <div
      ref={footerRef}
      data-pinned={pinned || pinnedToScreen || undefined}
      className={cn(
        "grid gap-3",
        secondary ? "grid-cols-2" : "grid-cols-1",
        sticky &&
          !pinnedToScreen &&
          "sticky bottom-0 z-20 -mx-4 bg-background px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] md:static md:mx-0 md:bg-transparent md:p-0",
        // The line and the bar's own ground belong to a bar with content under it, never to a button that simply follows its card.
        sticky &&
          pinned &&
          "before:absolute before:inset-x-0 before:-top-3 before:h-3 before:border-t before:border-border before:bg-background md:before:hidden",
        // Below lg (phones and tablets) the button sits in the one bar pinned to the screen's bottom, as every phone page acts.
        pinnedToScreen &&
          "max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:z-20 max-lg:mx-0 max-lg:border-t max-lg:border-border max-lg:bg-background max-lg:px-4 max-lg:pt-3 max-lg:pb-[calc(0.75rem+env(safe-area-inset-bottom))]",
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
      {primary}
    </div>
  )
}

export { MAIN_BUTTON_LABELS }
