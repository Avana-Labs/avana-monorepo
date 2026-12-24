"use client"

import * as React from "react"
import { formatFixedCurrency, formatNumber } from "@/app/lib/currency/format"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { FitFigure } from "@/app/lib/ui/fit-figure"

const YEAR_MS = 365 * 24 * 60 * 60 * 1000

/**
 * Live, real-time interest accrual — computed ENTIRELY on the client from stable inputs
 * (principal-derived yearly USD rate + the moment supply started) plus the wall clock, and
 * re-rendered on requestAnimationFrame so it counts up continuously. The value shows its
 * settled amount immediately (no flash to zero) and then ticks upward.
 *
 * WHY NOT read the Convex "earned" value: the ledger materialises interest lazily, so the
 * server snapshot is $0 for a freshly-supplied position — binding the display to it froze the
 * field at $0. Any interest the ledger HAS recorded is passed as `baseUsd`; the live accrual
 * adds on top, so the animation and the server number never fight (the caveat to watch for).
 * Because every input is read through a ref, a Convex re-render (fresh rate/anchor) is picked
 * up on the next frame without restarting the counter.
 */
function useAccruedUsd(anchorMs: number | null, ratePerYearUsd: number, baseUsd: number): number {
  const inputs = React.useRef({ anchorMs, ratePerYearUsd, baseUsd })
  inputs.current = { anchorMs, ratePerYearUsd, baseUsd }
  const [, tick] = React.useReducer((n: number) => n + 1, 0)

  React.useEffect(() => {
    let raf = 0
    let last = 0
    const loop = (ts: number) => {
      // ~20fps: smooth to the eye at a fraction of the cost of repainting every frame.
      if (ts - last >= 50) {
        last = ts
        tick()
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [])

  const { anchorMs: anchor, ratePerYearUsd: rate, baseUsd: base } = inputs.current
  if (anchor == null) return base
  return base + Math.max(0, (Date.now() - anchor) / YEAR_MS) * rate
}

/** The counter in the Preferences currency; `fit` shrinks it into a narrow cell as `FitFigure` does a still figure. */
function LiveUsd({ value, fractionDigits, fit = false }: { value: number; fractionDigits: number; fit?: boolean }) {
  const { ctx } = useCurrency()
  // The extra ticking decimals stop at 1,000: past it the counter reads like every other amount ("$18,464.53").
  const digits = Math.abs(value) >= 1_000 ? Math.min(fractionDigits, 2) : fractionDigits
  const text = formatFixedCurrency(value, ctx, digits)
  // FitFigure measures only when the text changes, not on every frame.
  if (fit) return <FitFigure value={text} className="tabular-nums" />
  return <span className="tabular-nums">{text}</span>
}

/**
 * Interest accrued in real time. `ratePerYearUsd` = principal × APY (e.g. $300k × 4.51%);
 * `anchorMs` is when the earliest position was supplied. Extra decimals are intentional — a
 * live counter that visibly ticks reads as "earning right now" rather than a static figure.
 */
export function LiveInterestEarnedUsd({
  anchorMs,
  ratePerYearUsd,
  baseUsd = 0,
  fractionDigits = 4,
}: {
  anchorMs: number | null
  ratePerYearUsd: number
  baseUsd?: number
  fractionDigits?: number
}) {
  const value = useAccruedUsd(anchorMs, ratePerYearUsd, baseUsd)
  return <LiveUsd value={value} fractionDigits={fractionDigits} />
}

/**
 * Debt interest accruing in real time — the same client-side accumulator as
 * {@link LiveInterestEarnedUsd}, for the owed (cost) side. `baseUsd` is the interest already
 * accrued to the snapshot moment, `anchorMs` is that moment, and `ratePerYearUsd` = debt × borrow
 * APY, so the figure ticks up from the current amount without double-counting. The red tone is
 * applied by the caller.
 */
export function LiveInterestOwedUsd({
  anchorMs,
  ratePerYearUsd,
  baseUsd = 0,
  fractionDigits = 4,
}: {
  anchorMs: number | null
  ratePerYearUsd: number
  baseUsd?: number
  fractionDigits?: number
}) {
  const value = useAccruedUsd(anchorMs, ratePerYearUsd, baseUsd)
  return <LiveUsd value={value} fractionDigits={fractionDigits} />
}

/**
 * Yield generated so far as a percentage of principal, ticking in real time. Small on a fresh
 * position, so precision adapts (more decimals while it is under a hundredth of a percent) — it
 * still reads as a live, non-zero number instead of a flat 0.00%.
 */
export function LiveYieldGeneratedPct({
  anchorMs,
  ratePerYearUsd,
  principalUsd,
  baseUsd = 0,
}: {
  anchorMs: number | null
  ratePerYearUsd: number
  principalUsd: number
  baseUsd?: number
}) {
  const accrued = useAccruedUsd(anchorMs, ratePerYearUsd, baseUsd)
  const pct = principalUsd > 0 ? (accrued / principalUsd) * 100 : 0
  const digits = pct > 0 && pct < 0.01 ? 6 : pct < 1 ? 4 : 2
  return (
    <span className="tabular-nums">
      {formatNumber(pct, { minimumFractionDigits: digits, maximumFractionDigits: digits })}%
    </span>
  )
}

/**
 * The time a sum of figures, each right as of its own time, is right as of when it grows at their summed rate:
 * `Σ base + (now − asOf) × Σ rate` equals `Σ (base + (now − asOfᵢ) × rateᵢ)`. Null when none carries a time (N4).
 */
export function blendedAsOfMs(items: ReadonlyArray<{ asOfMs?: number | null; ratePerYearUsd: number }>): number | null {
  let rate = 0
  let weighted = 0
  for (const item of items) {
    if (item.asOfMs == null || !Number.isFinite(item.asOfMs) || !(item.ratePerYearUsd > 0)) continue
    rate += item.ratePerYearUsd
    weighted += item.ratePerYearUsd * item.asOfMs
  }
  return rate > 0 ? weighted / rate : null
}

/**
 * A figure that grows at `ratePerYearUsd`: interest earned or owed, counting up from the recorded amount. It counts
 * from `asOfMs`, when `baseUsd` was right (the position's last accrual), else from when the figure arrives, so the
 * interest already in `baseUsd` is never counted twice and a reload never reads less than before it (N4: $211.69 fell
 * to $206.39 on reload when it counted from the page's load). With `monotonic` it never steps back while its rate holds
 * (a new rate is a deposit or a withdrawal, where it may). Portfolio's Earn and Borrow tabs.
 */
export function LiveAccruingUsd({
  baseUsd,
  ratePerYearUsd,
  asOfMs = null,
  monotonic = false,
  fractionDigits = 4,
  fit = false,
}: {
  baseUsd: number
  ratePerYearUsd: number
  asOfMs?: number | null
  monotonic?: boolean
  fractionDigits?: number
  fit?: boolean
}) {
  const arrivedMs = React.useMemo(() => Date.now(), [baseUsd])
  // Never a time ahead of now (a clock skew would read the figure below its base).
  const anchorMs = asOfMs != null && Number.isFinite(asOfMs) ? Math.min(asOfMs, arrivedMs) : arrivedMs
  const raw = useAccruedUsd(ratePerYearUsd > 0 ? anchorMs : null, Math.max(0, ratePerYearUsd), baseUsd)
  const shown = React.useRef<{ rate: number; value: number } | null>(null)
  let value = raw
  if (monotonic) {
    const last = shown.current
    value = last && last.rate === ratePerYearUsd ? Math.max(last.value, raw) : raw
    shown.current = { rate: ratePerYearUsd, value }
  }
  return <LiveUsd value={value} fractionDigits={fractionDigits} fit={fit} />
}

/** A "today" line's decimals: the app's two for every $ amount ("+$4.11", never "+$4.1119" or "+$0.0000", 23 Dec review). */
const TODAY_DIGITS = 2

/**
 * What a position has earned since midnight, counting up live: the line under Portfolio's Earned figure, as the 24h
 * change sits under a token's Value (Josue, 22 Dec). `ratePerYearUsd` = supplied × APY. Never more than the position's
 * whole interest (`totalUsd`, as of when it arrived): a deposit made this morning has earned only since then.
 */
export function LiveEarnedTodayUsd({
  ratePerYearUsd,
  totalUsd,
  asOfMs = null,
}: {
  ratePerYearUsd: number
  totalUsd: number
  /** When `totalUsd` was right (ms), as `LiveAccruingUsd` takes it. */
  asOfMs?: number | null
}) {
  const today = useTodayUsd(ratePerYearUsd, totalUsd, asOfMs)
  // Under half a cent reads as the wallet table's unchanged 24h line does: "• $0.00", no arrow and no green.
  if (today < 0.005) {
    return (
      <span className="whitespace-nowrap tabular-nums text-muted-foreground">
        • <LiveUsd value={0} fractionDigits={TODAY_DIGITS} />
      </span>
    )
  }
  return (
    <span className="whitespace-nowrap tabular-nums text-success">
      ▲ +<LiveUsd value={today} fractionDigits={TODAY_DIGITS} />
    </span>
  )
}

/**
 * The interest a debt has added since midnight, counting up live: the line under Portfolio's Debt figure. A cost, so
 * it reads "+$0.01" in the borrow APR's orange, with no up arrow. `ratePerYearUsd` = debt × borrow APR; `totalUsd`
 * is the debt's whole accrued interest, so a loan taken this morning counts only since then.
 */
export function LiveOwedTodayUsd({ ratePerYearUsd, totalUsd }: { ratePerYearUsd: number; totalUsd: number }) {
  const today = useTodayUsd(ratePerYearUsd, totalUsd)
  return (
    <span className="whitespace-nowrap tabular-nums text-orange-600 dark:text-orange-400">
      +<LiveUsd value={today} fractionDigits={TODAY_DIGITS} />
    </span>
  )
}

/** Interest since midnight at `ratePerYearUsd`, never more than `totalUsd` (as of when it arrived) plus what has accrued since. */
function useTodayUsd(ratePerYearUsd: number, totalUsd: number, asOfMs: number | null = null): number {
  const midnight = React.useMemo(() => {
    const day = new Date()
    day.setHours(0, 0, 0, 0)
    return day.getTime()
  }, [])
  const receivedMs = React.useMemo(() => Date.now(), [totalUsd])
  const arrivedMs = asOfMs != null && Number.isFinite(asOfMs) ? Math.min(asOfMs, receivedMs) : receivedMs
  const rate = Math.max(0, ratePerYearUsd)
  const sinceMidnight = useAccruedUsd(rate > 0 ? midnight : null, rate, 0)
  const total = totalUsd + Math.max(0, (Date.now() - arrivedMs) / YEAR_MS) * rate
  return Math.min(sinceMidnight, total)
}
