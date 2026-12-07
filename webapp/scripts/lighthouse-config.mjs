import routeConfig from "../config/performance-routes.json" with { type: "json" }

/** Shared Lighthouse route list, baseline rules and report readers for scripts and unit tests. */
export const LIGHTHOUSE_ROUTES = [
  ...routeConfig.primaryRoutes.map(({ route }) => route),
  ...routeConfig.actionRoutes.map(({ path }) => path),
]

/** Category scores, 0–100, higher is better. */
export const LIGHTHOUSE_CATEGORIES = ["performance", "accessibility", "best-practices", "seo"]

/** Numeric metrics, lower is better, keyed by the Lighthouse audit they are read from. */
export const LIGHTHOUSE_METRIC_AUDITS = {
  firstContentfulPaintMs: "first-contentful-paint",
  largestContentfulPaintMs: "largest-contentful-paint",
  totalBlockingTimeMs: "total-blocking-time",
  unusedJavaScriptBytes: "unused-javascript",
  totalByteWeightBytes: "total-byte-weight",
  domNodes: "dom-size-insight",
  mainThreadWorkMs: "mainthread-work-breakdown",
}

/**
 * How far a route may move from its recorded baseline before the gate fails. Lighthouse's simulated
 * mobile run varies by a few points between runs, so a score may drop 3 points and a metric may grow
 * 15% (plus a small absolute slack for metrics whose baseline is near zero) before it counts.
 */
export const BASELINE_TOLERANCE = {
  scorePoints: 3,
  metricRatio: 0.15,
  metricSlack: {
    firstContentfulPaintMs: 100,
    largestContentfulPaintMs: 250,
    totalBlockingTimeMs: 50,
    unusedJavaScriptBytes: 10 * 1024,
    totalByteWeightBytes: 20 * 1024,
    domNodes: 25,
    mainThreadWorkMs: 200,
  },
}

/**
 * Lighthouse must verify that an audit reached the intended application surface.
 * Without this, an error or loading screen could score in place of the
 * route while appearing to audit Borrow, Lend, or Swap.
 */
export const LIGHTHOUSE_ROUTE_MARKERS = Object.fromEntries([
  ...routeConfig.primaryRoutes.map(({ route, marker }) => [route, marker]),
  ...routeConfig.actionRoutes.map(({ path, marker }) => [path, marker]),
])

export const CHROME_FLAGS = "--headless --no-sandbox --disable-dev-shm-usage --disable-gpu"

/**
 * Lighthouse CLI flags. Mobile is Lighthouse's default form factor, with simulated throttling (slow 4G, a 4x
 * slower CPU): the numbers a phone user sees. `desktop` uses the desktop preset.
 */
export function lighthouseArgs({ url, outputPath, chromeFlags, formFactor = "mobile" }) {
  const args = [url, "--output=json", `--output-path=${outputPath}`, `--chrome-flags=${chromeFlags}`, "--quiet"]
  if (formFactor === "desktop") args.push("--preset=desktop")
  else if (formFactor !== "mobile") throw new Error(`Unknown Lighthouse form factor: ${formFactor}`)
  return args
}

/** Read required numeric data from the pinned Lighthouse report format. */
export function readLighthouseMetric(report, id) {
  const audit = report.audits[id]
  if (!audit) throw new Error(`Lighthouse report is missing ${id}`)
  if (audit.scoreDisplayMode === "notApplicable") return 0
  const value = id === "unused-javascript" ? audit.details?.overallSavingsBytes : audit.numericValue
  if (!Number.isFinite(value)) throw new Error(`Lighthouse report has no numeric value for ${id}`)
  return value
}

/** A category score from 0 to 100. */
export function readCategoryScore(report, category) {
  const value = report.categories[category]?.score
  if (!Number.isFinite(value)) throw new Error(`Lighthouse report has no ${category} score`)
  return Math.round(value * 100)
}

export function median(values) {
  if (values.length === 0) throw new Error("median of no values")
  const sorted = [...values].sort((left, right) => left - right)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? Math.round((sorted[middle - 1] + sorted[middle]) / 2) : sorted[middle]
}

/** One route's median scores and metrics over its runs. */
export function summarizeRuns(reports) {
  const row = {}
  for (const category of LIGHTHOUSE_CATEGORIES) {
    row[category] = median(reports.map((report) => readCategoryScore(report, category)))
  }
  for (const [metric, auditId] of Object.entries(LIGHTHOUSE_METRIC_AUDITS)) {
    row[metric] = Math.round(median(reports.map((report) => readLighthouseMetric(report, auditId))))
  }
  return row
}

/** The failures of one route's summary against its baseline; empty when the route holds its baseline. */
export function compareToBaseline(route, row, baseline, tolerance = BASELINE_TOLERANCE) {
  if (!baseline) return [`${route}: no baseline recorded (run with --update-baseline)`]
  const failures = []
  for (const category of LIGHTHOUSE_CATEGORIES) {
    const floor = baseline[category] - tolerance.scorePoints
    if (row[category] < floor) failures.push(`${route} ${category}: ${row[category]} < ${floor} (baseline ${baseline[category]})`)
  }
  for (const metric of Object.keys(LIGHTHOUSE_METRIC_AUDITS)) {
    const ceiling = Math.round(baseline[metric] * (1 + tolerance.metricRatio) + tolerance.metricSlack[metric])
    if (row[metric] > ceiling) failures.push(`${route} ${metric}: ${row[metric]} > ${ceiling} (baseline ${baseline[metric]})`)
  }
  return failures
}
