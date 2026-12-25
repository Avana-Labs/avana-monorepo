import { describe, expect, it } from "vitest"
import {
  BASELINE_TOLERANCE,
  LIGHTHOUSE_CATEGORIES,
  LIGHTHOUSE_METRIC_AUDITS,
  compareToBaseline,
  lighthouseArgs,
  median,
  readCategoryScore,
  readLighthouseMetric,
  summarizeRuns,
} from "../../scripts/lighthouse-config.mjs"

function report({ performance = 0.5, lcp = 8_000, unusedJs = 200_000 } = {}) {
  const categories = Object.fromEntries(LIGHTHOUSE_CATEGORIES.map((category) => [category, { score: 0.9 }]))
  categories.performance = { score: performance }
  const audits = Object.fromEntries(Object.values(LIGHTHOUSE_METRIC_AUDITS).map((id) => [id, { numericValue: 1_000 }]))
  audits["largest-contentful-paint"] = { numericValue: lcp }
  audits["unused-javascript"] = { numericValue: 430, details: { overallSavingsBytes: unusedJs } }
  return { categories, audits }
}

describe("Lighthouse report metrics", () => {
  it("reads the current DOM-size audit instead of silently recording zero", () => {
    expect(readLighthouseMetric({ audits: { "dom-size-insight": { numericValue: 710 } } }, "dom-size-insight")).toBe(
      710,
    )
  })

  it("reads unused JavaScript in bytes", () => {
    const report = { audits: { "unused-javascript": { numericValue: 430, details: { overallSavingsBytes: 64_026 } } } }
    expect(readLighthouseMetric(report, "unused-javascript")).toBe(64_026)
  })

  it("rejects missing or malformed measurements", () => {
    expect(() => readLighthouseMetric({ audits: {} }, "dom-size-insight")).toThrow("missing")
    expect(() => readLighthouseMetric({ audits: { metric: {} } }, "metric")).toThrow("no numeric value")
    expect(() => readCategoryScore({ categories: {} }, "seo")).toThrow("no seo score")
  })
})

describe("Lighthouse run settings", () => {
  it("measures with mobile simulated throttling, never the unthrottled 'provided' method", () => {
    const args = lighthouseArgs({ url: "http://127.0.0.1:3001/", outputPath: "out.json", chromeFlags: "--headless" })
    expect(args.join(" ")).not.toContain("throttling-method")
    expect(args.join(" ")).not.toContain("preset")
  })

  it("uses the desktop preset only when asked, and rejects unknown form factors", () => {
    const args = lighthouseArgs({ url: "u", outputPath: "o", chromeFlags: "", formFactor: "desktop" })
    expect(args).toContain("--preset=desktop")
    expect(() => lighthouseArgs({ url: "u", outputPath: "o", chromeFlags: "", formFactor: "tablet" })).toThrow()
  })
})

describe("Lighthouse baseline gate", () => {
  it("summarizes runs by their median", () => {
    expect(median([3, 1, 2])).toBe(2)
    expect(median([1, 2, 3, 4])).toBe(3)
    const row = summarizeRuns([report({ lcp: 9_000 }), report({ lcp: 8_000 }), report({ lcp: 20_000 })])
    expect(row.largestContentfulPaintMs).toBe(9_000)
    expect(row.performance).toBe(50)
    expect(row.unusedJavaScriptBytes).toBe(200_000)
  })

  it("passes a route that holds its baseline within the tolerance", () => {
    const baseline = summarizeRuns([report()])
    const noisy = { ...baseline, performance: baseline.performance - BASELINE_TOLERANCE.scorePoints }
    expect(compareToBaseline("/", baseline, baseline)).toEqual([])
    expect(compareToBaseline("/", noisy, baseline)).toEqual([])
  })

  it("fails a route whose score drops or whose metric grows past the tolerance", () => {
    const baseline = summarizeRuns([report()])
    const slower = summarizeRuns([report({ performance: 0.4, lcp: 10_000 })])
    const failures = compareToBaseline("/lend", slower, baseline)
    expect(failures).toHaveLength(2)
    expect(failures[0]).toMatch(/^\/lend performance: 40 < 47/)
    expect(failures[1]).toMatch(/^\/lend largestContentfulPaintMs: 10000 > 9450/)
  })

  it("fails a route with no recorded baseline rather than letting it through", () => {
    expect(compareToBaseline("/actions/swap", summarizeRuns([report()]), undefined)).toEqual([
      "/actions/swap: no baseline recorded (run with --update-baseline)",
    ])
  })
})
