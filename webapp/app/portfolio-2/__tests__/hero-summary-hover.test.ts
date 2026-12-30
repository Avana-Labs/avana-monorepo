import { describe, expect, it } from "vitest"
import { summaryAtTime, summaryRows, type PortfolioFigures } from "../portfolio-hero"

const p = (time: number, value: number) => ({ time, value, label: String(time) })
const series = {
  netValue: [p(0, 100), p(10, 150)],
  supplied: [p(0, 200), p(10, 300)],
  borrowed: [p(0, 100), p(10, 150)],
  healthFactor: [p(0, 2.4), p(10, 1.8)],
}
const live = { suppliedUsd: 300, borrowedUsd: 150, lowestHealthFactor: 1.8 } as PortfolioFigures

// The summary lists the chart's lines, so on hover each reads its own line at that time.
describe("summaryAtTime", () => {
  it("returns today's figures with no hovered time", () => {
    expect(summaryAtTime(series, null, live)).toEqual({ suppliedUsd: 300, borrowedUsd: 150, healthFactor: 1.8 })
  })

  it("reads Supplied, Borrowed and Health at the hovered time", () => {
    expect(summaryAtTime(series, 5, live)).toEqual({ suppliedUsd: 200, borrowedUsd: 100, healthFactor: 2.4 })
  })

  it("keeps today's health with no health line kept", () => {
    expect(summaryAtTime({ ...series, healthFactor: [] }, 5, live).healthFactor).toBe(1.8)
  })

  it("reads Staked at the hovered time, today's stake with none recorded", () => {
    const held = { ...live, stakedUsd: 247 }
    expect(summaryAtTime({ ...series, staked: [p(0, 100), p(10, 247)] }, 5, held).stakedUsd).toBe(100)
    expect(summaryAtTime(series, 5, held).stakedUsd).toBe(247)
  })
})

describe("summaryRows", () => {
  it("lists Staked after Deposited only while something is staked", () => {
    const labels = (stakedUsd?: number) => summaryRows({ ...live, stakedUsd }).map((row) => row.label)
    expect(labels(247)).toEqual(["Deposited", "Staked", "Borrowed", "Health"])
    expect(labels(0)).toEqual(["Deposited", "Borrowed", "Health"])
    expect(labels()).toEqual(["Deposited", "Borrowed", "Health"])
  })
})
