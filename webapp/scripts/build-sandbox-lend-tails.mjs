/**
 * Writes the Sandbox's Earn sparklines: the last 24 daily supply APYs of every Earn market, from the market files.
 * A page that draws the sparklines reads this one small file, not every market's whole detail file (3.6 MB of them).
 * Run it after the market files change: node scripts/build-sandbox-lend-tails.mjs
 */
import fs from "node:fs"
import { fileURLToPath } from "node:url"

const ROOT = fileURLToPath(new URL("../sandbox/app/lib/sandbox-data/snapshot/", import.meta.url))
/** The snapshot's last real day (snapshot-resolver.ts HISTORY_END) and the points a sparkline draws. */
const HISTORY_END = "2026-09-22"
const POINTS = 24

const tails = {}
for (const file of fs.readdirSync(`${ROOT}lend`).sort()) {
  const { hero } = JSON.parse(fs.readFileSync(`${ROOT}lend/${file}`, "utf8"))
  const points = (hero?.apy?.points ?? []).filter((point) => point.t <= HISTORY_END).slice(-POINTS)
  if (points.length > 0) tails[file.replace(/\.json$/, "").replaceAll("__", ":")] = points.map(({ t, v }) => ({ t, v }))
}
fs.writeFileSync(`${ROOT}lend-apy-tails.json`, `${JSON.stringify(tails)}\n`)
