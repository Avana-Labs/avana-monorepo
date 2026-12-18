#!/usr/bin/env node
/**
 * Every client chunk the build's server output names (prerendered HTML, RSC payloads, manifests, server code) must be
 * in the build's static output. app.avana.cc's home and Ask AI pages preloaded two chunks each that answered 404 on
 * every visit (#118, 17 Dec 2026). A missing one fails CI and is listed with the server files that name it, which
 * point at the route and module behind it.
 */
import fs from "node:fs"
import path from "node:path"
import process from "node:process"

const nextDir = path.resolve(process.argv[2] ?? ".next")
const serverDir = path.join(nextDir, "server")
const staticDir = path.join(nextDir, "static")
const CHUNK = /static\/(?:immutable\/)?chunks\/([A-Za-z0-9_~.-]+\.(?:js|css))/g
const READ = /\.(?:html|rsc|js|json|meta|body|segment)$/

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else out.push(full)
  }
  return out
}

const built = new Set(walk(staticDir).map((file) => path.basename(file)))
if (built.size === 0) {
  console.error(`No static output under ${staticDir}: run the build first.`)
  process.exit(1)
}

/** chunk file name -> server files that name it */
const missing = new Map()
let named = 0
for (const file of walk(serverDir)) {
  if (!READ.test(file) || file.endsWith(".map")) continue
  const text = fs.readFileSync(file, "utf8")
  for (const match of text.matchAll(CHUNK)) {
    named++
    const chunk = match[1]
    if (built.has(chunk)) continue
    const files = missing.get(chunk) ?? new Set()
    files.add(path.relative(nextDir, file).replaceAll(path.sep, "/"))
    missing.set(chunk, files)
  }
}

if (missing.size === 0) {
  console.log(`Chunk references: all ${named} names in .next/server are in .next/static (${built.size} files).`)
  process.exit(0)
}
console.error(`${missing.size} chunk(s) named by the server output are not in the static output:`)
for (const [chunk, files] of missing) {
  console.error(`- ${chunk}`)
  for (const file of [...files].slice(0, 8)) console.error(`    named in ${file}`)
}
process.exit(1)
