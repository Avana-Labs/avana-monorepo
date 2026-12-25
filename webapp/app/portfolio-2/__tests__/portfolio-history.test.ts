import { describe, expect, it } from "vitest"
import {
  DRAWN_POINT_MS,
  drawnPoints,
  SEEDED_DAYS,
  SEEDED_HOURLY_DAYS,
  seededSandboxHistory,
  seededTimeline,
  snapshotHistory,
  figuresMoved,
  withPoints,
  utcDayStart,
  type HistoryFigures,
} from "../chart/portfolio-history"

const HOUR = 3_600_000
const DAY = 86_400_000
const NOW = Date.UTC(2026, 11, 2, 15, 30)
const label = (time: number) => new Date(time).toISOString()

const figures: HistoryFigures = { netValueUsd: 1_000_000, suppliedUsd: 250_000, borrowedUsd: 120_000, lowestHealthFactor: 1.62 }

// On a chain, Portfolio 2's lines come from the wallet's daily snapshot; the note shows only until
// real history exists.
describe("snapshotHistory", () => {
  const row = (daysAgo: number, net: number, hf: number | null = 1.5) => ({
    day: utcDayStart(NOW) - daysAgo * DAY,
    netValueUsd: net,
    suppliedUsd: net / 2,
    borrowedUsd: net / 4,
    lowestHealthFactor: hf,
  })

  // #27: the chart moves the same day, so today's earlier points draw too; only a future one does not.
  it("draws every point before now, oldest first, today's included", () => {
    const history = snapshotHistory([row(0, 99), row(1, 30), row(3, 10), { ...row(0, 1), day: NOW + 1 }], [], NOW, label)
    expect(history.netValue.map((point) => point.value)).toEqual([10, 30, 99])
    expect(history.supplied.map((point) => point.value)).toEqual([5, 15, 49.5])
    expect(history.netValue[0]!.time).toBe(utcDayStart(NOW) - 3 * DAY)
  })

  it("prefers the accounts' daily debt for Borrowed, then today's points, and skips points without a health factor", () => {
    const debt = [{ time: utcDayStart(NOW) - DAY, value: 5, label: "a" }]
    const history = snapshotHistory([row(2, 20, null), row(1, 30), { ...row(0, 40), day: NOW - HOUR }], debt, NOW, label)
    expect(history.borrowed.map((point) => point.value)).toEqual([5, 10])
    expect(history.healthFactor.map((point) => point.value)).toEqual([1.5, 1.5])
  })

  // The hero's Pledged and Staked follow the hover; rows recorded before they were kept have none.
  it("keeps pledged and staked from the rows that have them, not drawn lines", () => {
    const history = snapshotHistory([row(2, 20), { ...row(1, 30), pledgedUsd: 800, stakedUsd: 5_000 }], [], NOW, label)
    expect(history.pledged!.map((point) => [point.time, point.value])).toEqual([[utcDayStart(NOW) - DAY, 800]])
    expect(history.staked!.map((point) => point.value)).toEqual([5_000])
    expect(history.netValue).toHaveLength(2)
  })
})

describe("withPoints and figuresMoved", () => {
  it("appends a session's points after each line's last one", () => {
    const base = { netValue: [{ time: 10, value: 1, label: "" }], supplied: [], borrowed: [], healthFactor: [] }
    const next = withPoints(base, [{ at: 5, figures }, { at: 20, figures }], label)
    expect(next.netValue.map((point) => point.time)).toEqual([10, 20])
    expect(next.supplied.map((point) => point.time)).toEqual([5, 20])
  })

  it("draws several actions within minutes as their latest point, not a scribble", () => {
    const start = Math.floor(NOW / DRAWN_POINT_MS) * DRAWN_POINT_MS
    const point = (at: number, lowestHealthFactor: number) => ({ at, figures: { ...figures, lowestHealthFactor } })
    const kept = drawnPoints([point(start, 1.6), point(start + 20_000, 9), point(start + 70_000, 1.4), point(start + DRAWN_POINT_MS, 1.5)])
    expect(kept.map(({ at, figures: f }) => [at, f.lowestHealthFactor])).toEqual([[start + 70_000, 1.4], [start + DRAWN_POINT_MS, 1.5]])
    expect(drawnPoints([])).toEqual([])
  })

  it("counts a transaction as a move, not price noise", () => {
    expect(figuresMoved({ ...figures, suppliedUsd: figures.suppliedUsd + 500 }, figures)).toBe(true)
    expect(figuresMoved({ ...figures, netValueUsd: figures.netValueUsd * 1.0001 }, figures)).toBe(false)
  })

  it("appends pledged and staked too, and counts a pledge or a stake as a move", () => {
    const base = { netValue: [], supplied: [], borrowed: [], healthFactor: [], staked: [{ time: 10, value: 1, label: "" }] }
    const next = withPoints(base, [{ at: 5, figures: { ...figures, pledgedUsd: 40, stakedUsd: 2 } }, { at: 20, figures: { ...figures, stakedUsd: 3 } }], label)
    expect(next.pledged!.map((point) => point.value)).toEqual([40])
    expect(next.staked!.map((point) => [point.time, point.value])).toEqual([[10, 1], [20, 3]])
    // Staking GHO leaves the net value where it was.
    expect(figuresMoved({ ...figures, stakedUsd: 5_000 }, { ...figures, stakedUsd: 0 })).toBe(true)
    expect(figuresMoved({ ...figures, pledgedUsd: 100 }, { ...figures, pledgedUsd: 100 })).toBe(false)
  })
})

// Portfolio 2 in Sandbox is fully filled, every range, never the "History appears here" note.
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

  it("formats each time's label once, and every line carries it", () => {
    const asked: number[] = []
    const history = seededSandboxHistory({ at: NOW, figures: { ...figures, pledgedUsd: 800, stakedUsd: 5_000 } }, "0xa11:portfolio", (time) => {
      asked.push(time)
      return label(time)
    })
    expect(asked).toEqual(seededTimeline(NOW))
    for (const points of Object.values(history)) {
      expect(points).toHaveLength(asked.length)
      expect(points.every((point) => point.label === label(point.time))).toBe(true)
    }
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

  it("walks pledged and staked to the anchor's sums, inside the net value, leaving the other lines as they were", () => {
    const plain = seededSandboxHistory(anchor, "0xa11:portfolio", label)
    expect(plain.pledged).toBeUndefined()
    expect(plain.staked).toBeUndefined()
    const held = seededSandboxHistory(
      { at: NOW, figures: { ...figures, pledgedUsd: 30_000, stakedUsd: 12_000 } },
      "0xa11:portfolio",
      label,
    )
    expect(held.pledged!.at(-1)!.value).toBeCloseTo(30_000, 6)
    expect(held.staked!.at(-1)!.value).toBeCloseTo(12_000, 6)
    expect(held.pledged!.length).toBe(held.netValue.length)
    expect(held.staked!.every((point) => point.value >= 0 && Number.isFinite(point.value))).toBe(true)
    expect(held.netValue.at(-1)!.value).toBeCloseTo(figures.netValueUsd, 6)
    expect(held.supplied).toEqual(plain.supplied)
    expect(held.borrowed).toEqual(plain.borrowed)
    expect(held.healthFactor).toEqual(plain.healthFactor)
  })
})
