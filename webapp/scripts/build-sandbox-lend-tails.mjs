import fs from "node:fs"
import { fileURLToPath } from "node:url"

const ROOT = fileURLToPath(new URL("../sandbox/app/lib/sandbox-data/snapshot/", import.meta.url))
const HISTORY_END = "2026-09-22"
const POINTS = 24

const tails = {}
for (const file of fs.readdirSync(`${ROOT}lend`).sort()) {
  const { hero } = JSON.parse(fs.readFileSync(`${ROOT}lend/${file}`, "utf8"))
  const points = (hero?.apy?.points ?? []).filter((point) => point.t <= HISTORY_END).slice(-POINTS)
  if (points.length > 0) tails[file.replace(/\.json$/, "").replaceAll("__", ":")] = points.map(({ t, v }) => ({ t, v }))
}
fs.writeFileSync(`${ROOT}lend-apy-tails.json`, `${JSON.stringify(tails)}\n`)
