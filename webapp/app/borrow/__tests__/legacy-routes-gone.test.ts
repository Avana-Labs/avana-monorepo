import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

/**
 * The old routes are gone: /multiply (Loop lives at /loop), /borrow/asset (asset pages are /borrow/assets/<id>) and
 * /borrow/pool (market pages are /borrow/markets/<id>). No route folder stays, and no code links to one.
 */

const THIS_FILE = fileURLToPath(import.meta.url)
const WEBAPP = path.resolve(path.dirname(THIS_FILE), "../../..")

const GONE_ROUTES = ["app/multiply", "app/borrow/asset", "app/borrow/pool"]

/** A quoted or templated path into an old Borrow route: "/borrow/pool/…", `/borrow/asset/${id}`. */
const OLD_BORROW_LINK = /["'`(]\/borrow\/(?:pool|asset)(?:[/?#"'`)])/
/** A quoted or templated path to /multiply. */
const OLD_MULTIPLY_LINK = /["'`(]\/multiply(?:[/?#"'`)])/

function codeFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === ".next") continue
    const full = path.join(dir, entry)
    if (statSync(full).isDirectory()) codeFiles(full, out)
    else if (/\.(ts|tsx|mts|mjs|js)$/.test(entry) && full !== THIS_FILE) out.push(full)
  }
  return out
}

function linksIn(root: string, pattern: RegExp): string[] {
  const dir = path.join(WEBAPP, root)
  if (!existsSync(dir)) return []
  return codeFiles(dir).flatMap((file) =>
    readFileSync(file, "utf8")
      .split("\n")
      .flatMap((line, index) => (pattern.test(line) ? [`${path.relative(WEBAPP, file)}:${index + 1}`] : [])),
  )
}

describe("old routes", () => {
  it("have no route folder left", () => {
    for (const route of GONE_ROUTES) expect(existsSync(path.join(WEBAPP, route)), route).toBe(false)
  })

  it("are linked from no code in the app or its tests", () => {
    expect(linksIn("app", OLD_BORROW_LINK)).toEqual([])
    expect(linksIn("tests", OLD_BORROW_LINK)).toEqual([])
    expect(linksIn("app", OLD_MULTIPLY_LINK)).toEqual([])
    expect(linksIn("tests", OLD_MULTIPLY_LINK)).toEqual([])
  })

  it("are linked from no Sandbox code", () => {
    expect(linksIn("sandbox", OLD_BORROW_LINK)).toEqual([])
  })
})
