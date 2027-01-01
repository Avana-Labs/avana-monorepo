// @vitest-environment node
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"

const ROOT = path.resolve(__dirname, "../../../..")

/** The files a module loads with it: its static imports and re-exports (type-only ones and `import()` left out). */
function staticImports(file: string): string[] {
  const source = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "")
  const specifiers: string[] = []
  for (const match of source.matchAll(/^\s*(?:import|export)\s+(type\s+)?([^;]*?)\s*from\s*["']([^"']+)["']/gm)) {
    if (match[1]) continue
    const names = match[2]!.replace(/\s+/g, " ")
    // `import { type A, type B } from` brings nothing at run time.
    if (/^\{[^}]*\}$/.test(names) && names.slice(1, -1).split(",").every((part) => !part.trim() || part.trim().startsWith("type "))) continue
    specifiers.push(match[3]!)
  }
  for (const match of source.matchAll(/^\s*import\s+["']([^"']+)["']/gm)) specifiers.push(match[1]!)
  return specifiers
}

function resolve(from: string, specifier: string): string | null {
  const base = specifier.startsWith("@sandbox/")
    ? path.join(ROOT, "sandbox", specifier.slice(9))
    : specifier.startsWith("@/convex/")
      ? path.join(ROOT, "..", "services/convex/convex", specifier.slice(9))
      : specifier.startsWith("@/")
        ? path.join(ROOT, specifier.slice(2))
        : specifier.startsWith(".")
          ? path.resolve(path.dirname(from), specifier)
          : null
  if (!base) return null
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`]) {
    if (/\.(ts|tsx|mjs|js)$/.test(candidate) && existsSync(candidate)) return candidate
  }
  return null
}

/** Every app file a page's code brings with it, and the package names it imports. */
function closure(entries: readonly string[]) {
  const files = new Map<string, string | null>()
  const packages = new Map<string, string>()
  const queue = entries.map((entry) => path.join(ROOT, entry))
  for (const file of queue) files.set(file, null)
  while (queue.length > 0) {
    const file = queue.shift()!
    for (const specifier of staticImports(file)) {
      const target = resolve(file, specifier)
      if (target === null) {
        if (!specifier.startsWith(".") && !specifier.startsWith("@/") && !packages.has(specifier)) packages.set(specifier, file)
        continue
      }
      if (files.has(target)) continue
      files.set(target, file)
      queue.push(target)
    }
  }
  const chain = (file: string) => {
    const out: string[] = []
    for (let at: string | null | undefined = file; at; at = files.get(at)) out.unshift(path.relative(ROOT, at).replace(/\\/g, "/"))
    return out.join(" -> ")
  }
  return { files, packages, chain }
}

// What a Sandbox page's session and its pages bring: the chain's read client (viem's client, transports and actions)
// is loaded only when a chain is read.
const SANDBOX_CODE = [
  "app/lib/sandbox-mode/sandbox-session-providers.tsx",
  "app/components/home-page-client.tsx",
  "app/earn/lend-client.tsx",
  "app/borrow/borrow-page-client.tsx",
  "app/ask/ask-page-client.tsx",
  "app/components/avana-session-providers.tsx",
  "app/portfolio-2/portfolio-2-client.tsx",
  "app/leverage/loop-client.tsx",
  "app/rewards/rewards-page-client.tsx",
  "app/umbrella/umbrella-workspace.tsx",
  "app/earn/[network]/[token]/page-client-shell.tsx",
  "app/borrow/[network]/collateral/[spoke]/[pair]/page-client-shell.tsx",
  "app/leverage/[network]/[spoke]/[pair]/page-client-shell.tsx",
]

describe("a Sandbox page's code", () => {
  const { files, packages, chain } = closure(SANDBOX_CODE)

  it("does not bring the chain's read client", () => {
    const reader = [...files.keys()].filter((file) => /app[\\/]lib[\\/]chain[\\/]public-client\.ts$/.test(file))
    expect(reader.map(chain)).toEqual([])
  })

  it("does not bring the wallet chains' definitions", () => {
    expect(packages.has("wagmi/chains") ? chain(packages.get("wagmi/chains")!) : null).toBeNull()
  })
})
