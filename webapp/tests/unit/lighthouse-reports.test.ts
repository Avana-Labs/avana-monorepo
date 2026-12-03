import { describe, expect, it } from "vitest"
import { readLighthouseMetric } from "../../scripts/lighthouse-config.mjs"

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
  })
})
