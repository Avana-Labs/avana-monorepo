/**
 * Lighthouse gate for the real production build (`npm run lighthouse:build`, then `npm run lighthouse:serve`).
 *
 * Each route is measured LH_RUNS times (default 3) with Lighthouse's mobile simulated throttling and its median
 * is compared with config/lighthouse-baseline.json: a route fails when it gets worse than its baseline by more
 * than BASELINE_TOLERANCE. `--update-baseline` records the measured medians instead, after a change that made
 * routes faster (the baseline only ever records real measurements, never targets).
 *
 * Env: LH_BASE_URL (default http://127.0.0.1:3001), LH_ROUTES (comma-separated subset), LH_RUNS, LH_OUTPUT_DIR,
 * LH_FORM_FACTOR (mobile | desktop), LH_ENABLE_GPU=1.
 */
import { spawn } from "node:child_process"
import { createRequire } from "node:module"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import process from "node:process"
import { URL, fileURLToPath } from "node:url"
import {
  CHROME_FLAGS,
  LIGHTHOUSE_ROUTE_MARKERS,
  LIGHTHOUSE_ROUTES,
  compareToBaseline,
  lighthouseArgs,
  summarizeRuns,
} from "./lighthouse-config.mjs"

const lighthouseCli = path.join(
  path.dirname(createRequire(import.meta.url).resolve("lighthouse/package.json")),
  "cli/index.js",
)
const baselinePath = fileURLToPath(new URL("../config/lighthouse-baseline.json", import.meta.url))

const baseUrl = process.env.LH_BASE_URL ?? "http://127.0.0.1:3001"
const formFactor = process.env.LH_FORM_FACTOR ?? "mobile"
const updateBaseline = process.argv.includes("--update-baseline")
const gpuEnabled = process.env.LH_ENABLE_GPU === "1" || process.argv.includes("--enable-gpu")
const chromeFlags = gpuEnabled ? CHROME_FLAGS.replace(" --disable-gpu", "") : CHROME_FLAGS
const runCount = Math.max(1, Number(process.env.LH_RUNS ?? 3))
const requestedRoutes = process.env.LH_ROUTES?.split(",")
  .map((route) => route.trim())
  .filter(Boolean)
const routes = requestedRoutes?.length ? requestedRoutes : LIGHTHOUSE_ROUTES
const unknownRoutes = routes.filter((route) => !LIGHTHOUSE_ROUTES.includes(route))
if (unknownRoutes.length > 0) {
  throw new Error(`Unknown Lighthouse routes: ${unknownRoutes.join(", ")}`)
}

function runLighthouseOnce(route, outputPath) {
  const url = new URL(route, baseUrl).toString()
  const args = [lighthouseCli, ...lighthouseArgs({ url, outputPath, chromeFlags, formFactor })]

  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { stdio: "inherit" })
    child.on("error", reject)
    child.on("exit", (code) => {
      if (code === 0) {
        resolve()
        return
      }

      reject(new Error(`Lighthouse failed for ${route} with exit code ${code}`))
    })
  })
}

/** Lighthouse now and then loses a trace (NO_NAVSTART); one retry keeps a long run from stopping on it. */
async function runLighthouse(route, outputPath) {
  try {
    await runLighthouseOnce(route, outputPath)
  } catch (error) {
    process.stderr.write(`${error.message}; retrying once\n`)
    await runLighthouseOnce(route, outputPath)
  }
}

async function assertRouteContent(route) {
  const response = await fetch(new URL(route, baseUrl))
  const html = await response.text()
  const expectedMarker = LIGHTHOUSE_ROUTE_MARKERS[route]

  if (!response.ok) {
    throw new Error(`${route} returned ${response.status} during the Lighthouse preflight`)
  }
  if (expectedMarker && !html.includes(expectedMarker)) {
    throw new Error(`${route} did not render its expected marker: ${expectedMarker}`)
  }
}

async function writeBaseline(baseline, formBaseline) {
  baseline[formFactor] = Object.fromEntries(
    LIGHTHOUSE_ROUTES.filter((route) => formBaseline[route]).map((route) => [route, formBaseline[route]]),
  )
  await fs.writeFile(baselinePath, `${JSON.stringify(baseline, null, 2)}\n`)
}

async function readBaseline() {
  try {
    return JSON.parse(await fs.readFile(baselinePath, "utf8"))
  } catch (error) {
    if (error.code === "ENOENT") return {}
    throw error
  }
}

const requestedOutputDir = process.env.LH_OUTPUT_DIR
const outputDir = requestedOutputDir
  ? path.resolve(requestedOutputDir)
  : await fs.mkdtemp(path.join(os.tmpdir(), "avana-lighthouse-"))
await fs.mkdir(outputDir, { recursive: true })
process.stdout.write(`${JSON.stringify({ lighthouseOutputDir: outputDir, formFactor, gpuEnabled, updateBaseline })}\n`)

const baseline = await readBaseline()
const formBaseline = baseline[formFactor] ?? {}
const failures = []

for (const route of routes) {
  await assertRouteContent(route)
  const reports = []
  for (let run = 1; run <= runCount; run += 1) {
    const outputPath = path.join(outputDir, `${route === "/" ? "home" : route.replaceAll(/[/?&=:%]/g, "_")}-${run}.json`)
    await runLighthouse(route, outputPath)
    reports.push(JSON.parse(await fs.readFile(outputPath, "utf8")))
  }

  const row = summarizeRuns(reports)
  process.stdout.write(`${JSON.stringify({ route, runs: runCount, ...row })}\n`)
  if (updateBaseline) {
    // Saved after every route, so a run that stops part way keeps what it measured.
    formBaseline[route] = row
    await writeBaseline(baseline, formBaseline)
  } else failures.push(...compareToBaseline(route, row, formBaseline[route]))
}

if (updateBaseline) {
  process.stdout.write(`Recorded ${routes.length} route(s) in ${baselinePath}\n`)
} else if (failures.length > 0) {
  process.stderr.write(`Lighthouse got worse than the baseline:\n${failures.map((failure) => `- ${failure}`).join("\n")}\n`)
  process.exit(1)
}
