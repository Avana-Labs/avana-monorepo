import fs from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"

/**
 * The Sandbox's sessions, engines and runtime load only on Sandbox pages. A static import of them from the app's
 * modules ships them to every chain-network page, where they never run: QA F-046 found a 75 KiB (gzip) chunk of them
 * unused on /umbrella, /loop and /dashboard. Import them with `next/dynamic` or `import()`; the Sandbox's own modules
 * (`app/lib/sandbox-mode/`, `sandbox/`) and tests may import them directly.
 */

const WEBAPP = path.resolve(__dirname, "../..")

/** Modules that bring the Sandbox's sessions, engines or runtime. */
const SANDBOX_ONLY = [
  /^@\/app\/lib\/sandbox-mode\/(sandbox-session-providers|umbrella-provider|loop-adapter|loop-markets-hydrator|reads|translations)$/,
  /^@sandbox\/app\/lib\/avana-session\/(avana-sessions-provider|convex-avana-sessions-provider|convex-session-provider)$/,
  /^@sandbox\/app\/lib\/(sandbox-engine|sandbox-runtime)\//,
]

/** Value imports (`import type` is erased), with their module specifier. */
const STATIC_IMPORT = /^\s*import\s+(?!type\s)[^;]*?\bfrom\s+["']([^"']+)["']/gm

function sourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === "__tests__" || entry.name === "node_modules") continue
      out.push(...sourceFiles(full))
    } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
      out.push(full)
    }
  }
  return out
}

describe("Sandbox bundle boundary", () => {
  it("finds the app's source files (sanity)", () => {
    expect(sourceFiles(path.join(WEBAPP, "app")).length).toBeGreaterThan(300)
  })

  it("never imports the Sandbox's sessions, engines or runtime statically outside the Sandbox's own modules", () => {
    const offenders: string[] = []
    for (const file of sourceFiles(path.join(WEBAPP, "app"))) {
      const relative = path.relative(WEBAPP, file).split(path.sep).join("/")
      if (relative.startsWith("app/lib/sandbox-mode/")) continue
      const source = fs.readFileSync(file, "utf8")
      for (const match of source.matchAll(STATIC_IMPORT)) {
        const specifier = match[1]!
        if (SANDBOX_ONLY.some((pattern) => pattern.test(specifier))) offenders.push(`${relative} → ${specifier}`)
      }
    }
    expect(offenders, `Load these with next/dynamic or import():\n${offenders.join("\n")}`).toEqual([])
  })

  it("recognises the import shapes it guards", () => {
    const find = (source: string) => [...source.matchAll(STATIC_IMPORT)].map((match) => match[1])
    expect(find('import { SandboxSessionProviders } from "@/app/lib/sandbox-mode/sandbox-session-providers"')).toEqual([
      "@/app/lib/sandbox-mode/sandbox-session-providers",
    ])
    expect(find('import {\n  a,\n  b,\n} from "@sandbox/app/lib/sandbox-runtime/react"')).toEqual([
      "@sandbox/app/lib/sandbox-runtime/react",
    ])
    expect(find('import type { X } from "@sandbox/app/lib/sandbox-engine/types"')).toEqual([])
    expect(find('const mod = await import("@/app/lib/sandbox-mode/reads")')).toEqual([])
  })
})
