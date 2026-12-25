import type { ReactNode } from "react"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"
import { HereMorph } from "@/app/components/morph"
import { FitFigure } from "@/app/lib/ui/fit-figure"
import { HERO_FIGURE_CLASS, STAT_VALUE_CLASS } from "@/app/lib/ui/type-scale"

export type HeroBalanceVariant = "default" | "strong" | "quiet" | "hero" | "stat"

type HeroBalanceDisplayProps = {
  value: string
  delta?: string
  deltaTone?: "positive" | "negative"
  meta?: string
  hidden?: boolean
  label?: string
  valueSuffix?: ReactNode
  subtitle?: ReactNode
  variant?: HeroBalanceVariant
  className?: string
}

function HeroDeltaText({
  value,
  tone,
  meta,
  variant = "default",
}: {
  value: string
  tone: "positive" | "negative"
  meta?: string
  variant?: HeroBalanceVariant
}) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <div
        className={
          tone === "positive"
            ? "flex min-w-0 items-center gap-1 whitespace-nowrap text-brand"
            : "flex min-w-0 items-center gap-1 whitespace-nowrap text-danger"
        }
      >
        <span
          className={cn(
            "shrink-0 leading-none",
            variant === "strong" || variant === "quiet" ? "text-[12px]" : "text-[11px]",
          )}
        >
          {tone === "positive" ? "▲" : "▼"}
        </span>
        <span
          className={cn(
            "min-w-0 tabular-nums",
            variant === "strong"
              ? "text-[15px] font-normal"
              : variant === "quiet"
                ? "text-[13px] font-normal lg:text-[14px]"
                : variant === "hero" || variant === "stat"
                  ? "text-[13px] font-normal"
                  : "text-[14px] font-medium",
          )}
        >
          <FitFigure value={value} />
        </span>
      </div>
      {/* Gives way before the change does. */}
      {meta ? <span className="min-w-0 shrink-[99] truncate text-[13px] font-normal text-muted-foreground">{meta}</span> : null}
    </div>
  )
}

export function HeroBalanceDisplay({
  value,
  delta,
  deltaTone = "positive",
  meta,
  hidden = false,
  label,
  valueSuffix,
  subtitle,
  variant = "default",
  className,
  valueMorph = false,
  valuePending = false,
  deltaPending = false,
  mutedCents = false,
}: HeroBalanceDisplayProps & {
  valueMorph?: boolean
  valuePending?: boolean
  deltaPending?: boolean
  /** The part after the decimal point in gray, as Aave Pro writes its net worth. */
  mutedCents?: boolean
}) {
  return (
    <div className={cn("space-y-1.5", className)}>
      {label ? (
        <span className="block text-[11px] font-normal uppercase leading-4 tracking-[0.06em] text-muted-foreground">
          {label}
        </span>
      ) : null}
      <div className="flex items-center gap-2">
        <MaybeHereFigure on={valueMorph}>
        <span
          className={cn(
            "min-w-0 leading-none text-foreground",
            variant === "strong"
              ? "text-[29px] font-normal tracking-[-0.015em] sm:text-[32px] md:text-[34px]"
              : // The page's one large figure (Portfolio 2's balance), its change line small under it.
                variant === "hero"
                ? HERO_FIGURE_CLASS
                : variant === "stat"
                ? // Portfolio's balance under its greeting: one notch over the tab figures' 20px.
                  cn(STAT_VALUE_CLASS, "text-[24px]")
                : variant === "quiet"
                ? "font-data text-[clamp(1.15rem,1.25vw,1.5rem)] font-normal tracking-[-0.02em]"
                : "text-[26px] font-normal tracking-[-0.015em] sm:text-[28px] md:text-[30px]",
          )}
        >
          {valuePending ? (
            // The figure is not complete yet: a gray pill, never a partial sum (Portfolio headline).
            <Skeleton data-testid="hero-balance-pending" className="inline-block h-[1em] w-28 align-middle" />
          ) : hidden ? (
            "••••••••"
          ) : (
            <FitFigure value={value} render={mutedCents ? withMutedCents : undefined} />
          )}
        </span>
        </MaybeHereFigure>
        {valueSuffix}
      </div>
      {deltaPending ? (
        // The change line's place while the history loads: an unseen line of its own type holds its exact height under the bar, so the figures under it never move when it lands.
        <div className="relative flex items-center" data-testid="hero-delta-pending">
          <span aria-hidden className="invisible text-[13px] tabular-nums">
            0
          </span>
          <Skeleton className="absolute left-0 h-3 w-28 rounded-xs" />
        </div>
      ) : hidden ? (
        <span className="text-[13px] text-muted-foreground">••••••••</span>
      ) : delta === undefined ? null : (
        <HeroDeltaText
          value={delta}
          tone={deltaTone}
          meta={meta}
          variant={variant}
        />
      )}
      {subtitle ? <div className="text-[13px] text-muted-foreground">{hidden ? "••••••••" : subtitle}</div> : null}
    </div>
  )
}

export function resolveDeltaTone(delta: string): "positive" | "negative" {
  return delta.trim().startsWith("-") || delta.includes("-$") ? "negative" : "positive"
}

/** "$1,058,680" in the figure's own colour, ".26" in gray; the viewer's own decimal mark, the last one with two digits. */
export function withMutedCents(text: string): ReactNode {
  const cents = /[.,\u066b]\p{Nd}{2}(?=\P{Nd}*$)/u.exec(text)
  if (!cents) return text
  const end = cents.index + cents[0].length
  return (
    <>
      {text.slice(0, cents.index)}
      <span className="text-muted-foreground">{cents[0]}</span>
      {text.slice(end)}
    </>
  )
}

function MaybeHereFigure({ on, children }: { on: boolean; children: ReactNode }) {
  return on ? <HereMorph part="figure">{children}</HereMorph> : <>{children}</>
}
