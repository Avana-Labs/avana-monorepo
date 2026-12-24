"use client"

import { useCallback, useMemo, type KeyboardEvent } from "react"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { Slider } from "@/components/ui/slider"
import { cn } from "@/lib/utils"
import { formatMultiple } from "@/app/lib/format"
import {
  ACTION_FIELD_SURFACE_CLASS,
  ACTION_INSET_CLASS,
  ACTION_SECONDARY_SURFACE_CLASS,
} from "@/app/components/action-page/action-surface-tokens"
import {
  LOOP_ACTION_MIN_LEVERAGE,
  LOOP_ACTION_SLIDER_MAX,
  LOOP_ACTION_SLIDER_STEP,
} from "@/app/lib/loop-system/leverage-limits"

const SCALE_TICK_COUNT = 5

/** The thumb's diameter in px: the native slider's (invisible) thumb has the same size, so dragging lands on it. */
const THUMB_PX = 44

/**
 * Pill / live value: the app's one multiple style, 2 decimals ("5.50×"), as the Loop list shows the same leverage
 * (it read "5.50×" there and "5.5×" on the slider, QA 22 Dec).
 */
function formatMultiplier(value: number) {
  return Number.isFinite(value) ? formatMultiple(value) : "—×"
}

function formatRulerValue(value: number, suffix?: string) {
  if (!suffix) return formatMultiplier(value)
  const rounded = Math.round(value * 100) / 100
  const formatted = Number.isInteger(rounded)
    ? String(rounded)
    : rounded.toFixed(2).replace(/0+$/, "").replace(/\.$/, "")
  return `${formatted}${suffix}`
}

/** The thumb's value: a multiplier as the list shows it ("5.50×"); a percent stays whole ("25%"). */
function formatThumbValue(value: number, suffix?: string) {
  if (suffix) return formatRulerValue(value, suffix)
  return formatMultiplier(value)
}

/** Scale labels: 2 decimals, as every other multiple ("3.25×", "5.50×", "10.00×"). */
function formatTickLabel(value: number) {
  return Number.isFinite(value) ? formatMultiple(value) : "—"
}

function formatRulerTickLabel(value: number, suffix?: string) {
  if (!suffix) return formatTickLabel(value)
  const rounded = Math.round(value * 100) / 100
  if (Number.isInteger(rounded)) return `${rounded}${suffix}`
  const oneDecimal = Math.round(rounded * 10) / 10
  const formatted = Math.abs(oneDecimal - rounded) < 1e-9 ? oneDecimal.toFixed(1) : rounded.toFixed(2)
  return `${formatted}${suffix}`
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

function stepDecimals(step: number) {
  const fraction = String(step).split(".")[1]
  return fraction?.length ?? 0
}

function snapToStep(value: number, min: number, max: number, step: number) {
  const precision = stepDecimals(step)
  const steps = Math.round((value - min) / step)
  const snapped = min + steps * step
  return Number(clamp(snapped, min, max).toFixed(precision))
}

function buildScaleTicks(min: number, max: number, count = SCALE_TICK_COUNT): number[] {
  if (!(max > min) || count < 2) return min === max ? [min] : [min, max]
  const span = max - min
  return Array.from({ length: count }, (_, index) => {
    const raw = min + (span * index) / (count - 1)
    return Math.round(raw * 100) / 100
  })
}

/** The Avana-cyan fill's opacity at the track's start; it rises to full cyan where the fill ends, at the thumb. */
const FILL_START_ALPHA = 0.4

export type LeverageSegment = { fill: number; startAlpha: number; endAlpha: number }

/**
 * The track's segments, one between each pair of marks, and how much of each the value fills (0–1). The filled part
 * is one gradient from light cyan at the start to full cyan at the value, so each segment carries its slice of it.
 */
export function leverageSegments(markCount: number, fillFraction: number): LeverageSegment[] {
  const count = Math.max(1, markCount - 1)
  const reach = clamp(fillFraction, 0, 1)
  const alphaAt = (position: number) =>
    reach > 0 ? FILL_START_ALPHA + (1 - FILL_START_ALPHA) * clamp(position / reach, 0, 1) : FILL_START_ALPHA
  return Array.from({ length: count }, (_, index) => {
    const start = index / count
    const end = (index + 1) / count
    const fill = clamp((reach - start) * count, 0, 1)
    return { fill, startAlpha: alphaAt(start), endAlpha: alphaAt(Math.min(end, reach)) }
  })
}

const cyan = (alpha: number) => `hsl(var(--brand) / ${Math.round(alpha * 1000) / 1000})`

/**
 * A slider in Robinhood's pattern (C25): a segmented track with gaps at its marks, the filled segments in one
 * Avana-cyan gradient from light to full cyan and the rest grey, and a large round cyan thumb holding the value in
 * white, ringed in the page colour. A native range input under the hood keeps drag, the slider role and its ARIA;
 * arrows step and Home and End jump to the ends. The Loop page, the Loop sidebar and Borrow's Remove use it.
 */
export function ActionLeverageRuler({
  value,
  onChange,
  min = LOOP_ACTION_MIN_LEVERAGE,
  max = LOOP_ACTION_SLIDER_MAX,
  step = LOOP_ACTION_SLIDER_STEP,
  label = "Multiplier",
  valueSuffix,
  subvalue,
  variant = "embedded",
  pending = false,
  showMax = false,
}: {
  value: string
  onChange: (value: string) => void
  min?: number
  max?: number
  step?: number
  label?: string
  valueSuffix?: string
  subvalue?: string
  /** card/embedded: spacing only. field: the gray box of the Trade tabs, so Remove matches the cards above it. */
  variant?: "card" | "embedded" | "field"
  /** The range is not read yet: the same slider at rest, with no figures and nothing to drag. */
  pending?: boolean
  /** "Max 3.7×" at the slider's end, over its right edge; a click moves the thumb there (the Loop ruler). */
  showMax?: boolean
}) {
  const { t } = useTranslation()
  const parsed = Number.parseFloat(value)
  const currentValue = Number.isFinite(parsed) ? snapToStep(parsed, min, max, step) : min
  const fraction = max > min ? clamp((currentValue - min) / (max - min), 0, 1) : 0
  const ticks = useMemo(() => buildScaleTicks(min, max), [min, max])
  // A leverage range writes no figures under the bar: the thumb holds the value, and "1x" and the max underneath read as
  // clutter on Loop and Deleverage alike (S7-31, run 7). A percentage keeps its round, clickable marks.
  const labels = valueSuffix ? ticks : []
  const segments = useMemo(() => leverageSegments(ticks.length, fraction), [fraction, ticks.length])
  const thumbLabel = formatThumbValue(currentValue, valueSuffix)

  const publishValue = useCallback(
    (next: number) => {
      onChange(String(snapToStep(next, min, max, step)))
    },
    [max, min, onChange, step],
  )

  // The same keys in every browser (and in tests): an arrow moves one step, Home and End go to the ends.
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const next =
      event.key === "ArrowRight" || event.key === "ArrowUp"
        ? currentValue + step
        : event.key === "ArrowLeft" || event.key === "ArrowDown"
          ? currentValue - step
          : event.key === "Home"
            ? min
            : event.key === "End"
              ? max
              : null
    if (next === null) return
    event.preventDefault()
    publishValue(next)
  }

  return (
    // Inset as a card's text, with no fill or border, so the label lines up with the cards above it (L9).
    <div
      className={variant === "field" ? cn(ACTION_FIELD_SURFACE_CLASS, ACTION_SECONDARY_SURFACE_CLASS, "pb-5") : cn(ACTION_INSET_CLASS, "pb-3 pt-4")}
      data-testid="action-leverage-ruler"
    >
      {/* The label alone: the thumb holds the value, so no pill repeats it (L9). A screen reader still hears it. */}
      <div
        // The name of a field, as the cards above it name theirs (S7-31).
        className="flex items-center justify-between gap-3 text-[14px] font-normal leading-5 text-muted-foreground"
      >
        <span>
          {t(label)}
          {/* No value while the ruler waits for its market: a shell's "1.00×" is not the market's leverage (B3). */}
          <span className="sr-only" aria-live="polite" aria-atomic="true" data-testid="action-leverage-value">
            {pending ? null : formatRulerValue(currentValue, valueSuffix)}
          </span>
        </span>
        {showMax && !pending ? (
          <button
            type="button"
            onClick={() => publishValue(max)}
            className="tap-area-y relative tabular-nums transition-colors [--tap-min:32px] hover:text-foreground"
            data-testid="action-leverage-max"
          >
            {`${t("Max")} ${formatThumbValue(max, valueSuffix)}`}
          </button>
        ) : null}
      </div>

      {/* Left to right in Arabic too, as the health bar: the thumb and the fill are placed from the left. */}
      <div dir="ltr" className={cn("relative px-2", variant === "embedded" ? "mt-6" : "mt-7")}>
        {/* The track: the loading shell draws this same bar (SidebarShellLeverage); here it holds the segments. */}
        <div
          className="pointer-events-none absolute inset-x-2 top-1/2 z-0 h-1.5 -translate-y-1/2 rounded-full bg-border/70"
          style={{ background: "transparent" }}
          data-testid="action-leverage-track"
          aria-hidden
        >
          <div className="flex h-full gap-1">
            {segments.map((segment, index) => (
              <div
                key={index}
                className="relative h-full flex-1 overflow-hidden rounded-full bg-muted"
                data-testid="action-leverage-segment"
                data-fill={Math.round(segment.fill * 100)}
              >
                {segment.fill > 0 ? (
                  <div
                    className="absolute inset-y-0 left-0 rounded-full transition-[width] duration-150 ease-out motion-reduce:transition-none"
                    style={{
                      width: `${segment.fill * 100}%`,
                      backgroundImage: `linear-gradient(to right, ${cyan(segment.startAlpha)}, ${cyan(segment.endAlpha)})`,
                    }}
                  />
                ) : null}
              </div>
            ))}
          </div>
        </div>
        <Slider
          min={min}
          max={max}
          step={step}
          disabled={pending}
          value={[currentValue]}
          onValueChange={(values) => publishValue(values[0] ?? min)}
          onKeyDown={onKeyDown}
          aria-label={t(label)}
          aria-valuetext={pending ? undefined : thumbLabel}
          className="peer relative z-20 h-7 w-full touch-none appearance-none bg-transparent focus-visible:ring-0 focus-visible:ring-offset-0 [&::-webkit-slider-runnable-track]:h-7 [&::-webkit-slider-runnable-track]:bg-transparent [&::-webkit-slider-thumb]:-mt-2 [&::-webkit-slider-thumb]:h-11 [&::-webkit-slider-thumb]:w-11 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:border-0 [&::-webkit-slider-thumb]:bg-transparent [&::-webkit-slider-thumb]:opacity-0 [&::-moz-range-track]:h-7 [&::-moz-range-track]:bg-transparent [&::-moz-range-thumb]:h-11 [&::-moz-range-thumb]:w-11 [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-transparent [&::-moz-range-thumb]:opacity-0"
        />
        {/* Where the native thumb sits (its centre runs from half a thumb in at each end), so drag and display agree. */}
        <div
          className="pointer-events-none absolute top-1/2 z-10 flex size-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-brand font-data text-[13px] font-medium tabular-nums text-brand-foreground shadow-elev-2 ring-4 ring-background transition-[left] duration-150 ease-out motion-reduce:transition-none peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-brand/60"
          style={{ left: `calc(0.5rem + ${THUMB_PX / 2}px + (100% - 1rem - ${THUMB_PX}px) * ${fraction})` }}
          data-testid="action-leverage-thumb"
          aria-hidden
        >
          {pending ? null : thumbLabel}
        </div>
      </div>

      {labels.length ? (
      <div
        dir="ltr"
        className={cn("mt-3 grid px-1 font-data text-[12px] font-medium text-muted-foreground", pending && "invisible")}
        style={{ gridTemplateColumns: `repeat(${labels.length}, minmax(0, 1fr))` }}
        data-testid="action-leverage-ticks"
      >
        {/* Each mark's label sets the value to it (B13: 0/25/50/75/100% on Remove were not clickable). The mark the
            thumb sits on keeps its place but hides: the thumb already reads "0%", so it never shows twice. */}
        {labels.map((tick, index) =>
          // No "0%" chip (R2#20): removing nothing is no choice. Its column stays, so the other marks keep their places.
          tick === 0 && valueSuffix === "%" ? (
            <span key={`${tick}-${index}`} aria-hidden />
          ) : (
          <button
            type="button"
            key={`${tick}-${index}`}
            onClick={() => publishValue(tick)}
            aria-hidden={tick === currentValue ? true : undefined}
            tabIndex={tick === currentValue ? -1 : undefined}
            className={cn(
              "tap-area-y relative tabular-nums transition-colors [--tap-min:32px] hover:text-foreground",
              index === 0 ? "text-left" : index === labels.length - 1 ? "text-right" : "text-center",
              tick === currentValue && "invisible",
            )}
          >
            {formatRulerTickLabel(tick, valueSuffix)}
          </button>
          ),
        )}
      </div>
      ) : null}

      {subvalue ? (
        <div className="mt-4 text-right text-[14px] tabular-nums text-muted-foreground" aria-live="polite">
          {subvalue}
        </div>
      ) : null}
    </div>
  )
}
