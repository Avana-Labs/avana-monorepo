import { describe, expect, it } from "vitest"
import {
  SEEDED_DAYS,
  SEEDED_HOURLY_DAYS,
  seededSandboxHistory,
  seededTimeline,
  snapshotHistory,
  utcDayStart,
  type HistoryFigures,
} from "../chart/portfolio-history"

const HOUR = 3_600_000
const DAY = 86_400_000
const NOW = Date.UTC(2026, 11, 2, 15, 30)
const label = (time: number) => new Date(time).toISOString()

const figures: HistoryFigures = { netValueUsd: 1_000_000, suppliedUsd: 250_000, borrowedUsd: 120_000, lowestHealthFactor: 1.62 }

// Josue (2 Dec 2026): on a chain, Portfolio 2's lines come from the wallet's daily snapshot; the note shows only until
// real history exists.
describe("snapshotHistory", () => {
  const row = (daysAgo: number, net: number, hf: number | null = 1.5) => ({
    day: utcDayStart(NOW) - daysAgo * DAY,
    netValueUsd: net,
    suppliedUsd: net / 2,
    borrowedUsd: net / 4,
    lowestHealthFactor: hf,
  })

  it("draws the days before today, oldest first, and leaves today to the live figure", () => {
    const history = snapshotHistory([row(0, 99), row(1, 30), row(3, 10)], [], NOW, label)
    expect(history.netValue.map((point) => point.value)).toEqual([10, 30])
    expect(history.supplied.map((point) => point.value)).toEqual([5, 15])
    expect(history.borrowed.map((point) => point.value)).toEqual([2.5, 7.5])
    expect(history.netValue[0]!.time).toBe(utcDayStart(NOW) - 3 * DAY)
  })

  it("prefers the accounts' daily debt for Borrowed and skips days without a health factor", () => {
    const debt = [{ time: NOW - 30 * DAY, value: 5, label: "a" }]
    const history = snapshotHistory([row(2, 20, null), row(1, 30)], debt, NOW, label)
    expect(history.borrowed).toEqual(debt)
    expect(history.healthFactor.map((point) => point.value)).toEqual([1.5])
  })

  it("has no history from today's snapshot alone, so the chart keeps its note", () => {
    const history = snapshotHistory([row(0, 99)], [], NOW, label)
    expect(Object.values(history).every((points) => points.length === 0)).toBe(true)
  })
})

// Josue (2 Dec 2026): Portfolio 2 in Sandbox is fully filled, every range, never the "History appears here" note.
describe("seededSandboxHistory", () => {
  const anchor = { at: NOW, figures }

  it("covers a year a day at a time, then the last week an hour at a time, before the anchor's hour", () => {
    const times = seededTimeline(NOW)
    const last = Math.floor(NOW / HOUR) * HOUR - HOUR
    expect(times.at(-1)).toBe(last)
    expect(times[0]).toBeLessThanOrEqual(NOW - SEEDED_DAYS * DAY)
    const hourly = times.filter((time) => time > last - SEEDED_HOURLY_DAYS * DAY)
    expect(hourly.every((time, index) => index === 0 || time - hourly[index - 1]! === HOUR)).toBe(true)
    expect(times.every((time, index) => index === 0 || time > times[index - 1]!)).toBe(true)
  })

  it("ends every line on the anchor's figures and fills every range", () => {
    const history = seededSandboxHistory(anchor, "0xa11:portfolio", label)
    expect(history.netValue.at(-1)!.value).toBeCloseTo(figures.netValueUsd, 6)
    expect(history.supplied.at(-1)!.value).toBeCloseTo(figures.suppliedUsd, 6)
    expect(history.borrowed.at(-1)!.value).toBeCloseTo(figures.borrowedUsd, 6)
    expect(history.healthFactor.at(-1)!.value).toBeCloseTo(figures.lowestHealthFactor!, 6)
    for (const span of [DAY, 7 * DAY, 30 * DAY, 90 * DAY, 365 * DAY]) {
      for (const points of Object.values(history)) {
        expect(points.filter((point) => point.time >= NOW - span).length).toBeGreaterThanOrEqual(2)
      }
    }
  })

  it("draws the same past for the same wallet, and keeps every figure sensible", () => {
    const a = seededSandboxHistory(anchor, "0xa11:portfolio", label)
    const b = seededSandboxHistory(anchor, "0xa11:portfolio", label)
    expect(a).toEqual(b)
    expect(a.supplied.every((point) => point.value >= 0 && Number.isFinite(point.value))).toBe(true)
    expect(a.borrowed.every((point) => point.value >= 0 && Number.isFinite(point.value))).toBe(true)
    expect(a.healthFactor.every((point) => point.value >= 1.05)).toBe(true)
    expect(a.netValue.every((point) => Number.isFinite(point.value))).toBe(true)
  })

  it("keeps a zero figure at zero and draws no health factor without debt", () => {
    const history = seededSandboxHistory(
      { at: NOW, figures: { netValueUsd: 5_000, suppliedUsd: 0, borrowedUsd: 0, lowestHealthFactor: null } },
      "0xa11:portfolio",
      label,
    )
    expect(history.supplied.every((point) => point.value === 0)).toBe(true)
    expect(history.borrowed.every((point) => point.value === 0)).toBe(true)
    expect(history.healthFactor).toEqual([])
    expect(history.netValue.length).toBeGreaterThan(SEEDED_DAYS)
  })
})
