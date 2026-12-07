import fs from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"

/**
 * The faucet wallet's key (FAUCET_SIGNER_PRIVATE_KEY) stays on the server. Every module of app/lib/faucet imports
 * `server-only`, so a client component that imports one fails the build; only server code (API routes and the faucet's
 * own modules) imports them; the key is read in app/lib/faucet/server.ts only, and no NEXT_PUBLIC_ name or the
 * build's `env` block carries it.
 */

const WEBAPP = path.resolve(__dirname, "../..")
const FAUCET_DIR = path.join(WEBAPP, "app/lib/faucet")
const KEY_NAME = "FAUCET_SIGNER_PRIVATE_KEY"

function sourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === "__tests__" || entry.name === "node_modules" || entry.name === ".next") continue
      out.push(...sourceFiles(full))
    } else if (/\.(ts|tsx|mjs|js)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
      out.push(full)
    }
  }
  return out
}

const rel = (file: string) => path.relative(WEBAPP, file).split(path.sep).join("/")
const FAUCET_IMPORT = /(?:from\s+|import\s*\(\s*|import\s+)["'](?:@\/app\/lib\/faucet|[./]+(?:lib\/)?faucet)(?:\/[^"']*)?["']/

describe("faucet key stays on the server", () => {
  it("finds the faucet's modules (sanity)", () => {
    expect(sourceFiles(FAUCET_DIR).map(rel)).toEqual(expect.arrayContaining(["app/lib/faucet/server.ts", "app/lib/faucet/grant.ts"]))
  })

  it("marks every faucet module server-only", () => {
    const missing = sourceFiles(FAUCET_DIR).filter((file) => !/^import "server-only"$/m.test(fs.readFileSync(file, "utf8")))
    expect(missing.map(rel)).toEqual([])
  })

  it("is imported only by API routes and the faucet's own modules, never by a client module", () => {
    const offenders: string[] = []
    for (const file of sourceFiles(path.join(WEBAPP, "app"))) {
      const relative = rel(file)
      if (relative.startsWith("app/lib/faucet/")) continue
      const source = fs.readFileSync(file, "utf8")
      if (!FAUCET_IMPORT.test(source)) continue
      if (!relative.startsWith("app/api/") || /^\s*["']use client["']/m.test(source)) offenders.push(relative)
    }
    expect(offenders).toEqual([])
  })

  it("reads the key in server.ts only, and never under a public name or in the build's env", () => {
    const readers = [...sourceFiles(path.join(WEBAPP, "app")), ...sourceFiles(path.join(WEBAPP, "lib")), ...sourceFiles(path.join(WEBAPP, "components"))]
      .filter((file) => fs.readFileSync(file, "utf8").includes(KEY_NAME))
      .map(rel)
    expect(readers).toEqual(["app/lib/faucet/server.ts"])
    const config = fs.readFileSync(path.join(WEBAPP, "next.config.mjs"), "utf8")
    expect(config).not.toMatch(/FAUCET/)
    expect(fs.readFileSync(path.join(WEBAPP, ".env.example"), "utf8")).not.toMatch(/NEXT_PUBLIC_[A-Z_]*FAUCET/)
  })

  it("recognises the import shapes it guards", () => {
    expect(FAUCET_IMPORT.test('import { faucetFromEnv } from "@/app/lib/faucet/server"')).toBe(true)
    expect(FAUCET_IMPORT.test('const m = await import("../lib/faucet/grant")')).toBe(true)
    expect(FAUCET_IMPORT.test('import { grantRows } from "@/app/lib/onboarding/grant-progress"')).toBe(false)
  })
})
