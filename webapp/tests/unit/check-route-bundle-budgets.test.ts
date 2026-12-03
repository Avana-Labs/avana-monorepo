import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { gzipSync } from "node:zlib"
import { afterEach, describe, expect, it } from "vitest"
import { collectRouteInitialFiles, runRouteBundleBudgets } from "../../scripts/check-route-bundle-budgets.mjs"

const temporaryDirectories: string[] = []
afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) fs.rmSync(directory, { recursive: true, force: true })
})

/** Incompressible text of about `kib` KiB gzip, so a chunk's gzip size is known to a few percent. */
function chunkOfKiB(kib: number) {
  let seed = 7
  let text = ""
  while (text.length < kib * 1024 * 1.4) {
    seed = (seed * 48271) % 2147483647
    text += seed.toString(36)
  }
  return text
}

/**
 * A dist folder in the shape `next build` writes with the Turbopack root at the monorepo (2026-12-02 build of /umbrella):
 * entries named `[project]/webapp/app/…`, the manifest assigned on `globalThis.__RSC_MANIFEST`.
 */
function writeUmbrellaBuild(distDir: string) {
  const chunks = {
    runtime: "static/chunks/turbopack-10s3rqoaawht4.js",
    layout: "static/chunks/1vvhctjerzgbt.js",
    page: "static/chunks/0_76-jwhtjk30.js",
    og: "static/chunks/2cg_wecn55luz.js",
  }
  fs.mkdirSync(path.join(distDir, "static/chunks"), { recursive: true })
  fs.writeFileSync(path.join(distDir, chunks.runtime), chunkOfKiB(10))
  fs.writeFileSync(path.join(distDir, chunks.layout), chunkOfKiB(40))
  fs.writeFileSync(path.join(distDir, chunks.page), chunkOfKiB(60))
  fs.writeFileSync(path.join(distDir, chunks.og), chunkOfKiB(5))
  fs.mkdirSync(path.join(distDir, "server/app/umbrella/page"), { recursive: true })
  const entryJSFiles = {
    "[project]/webapp/app/opengraph-image--metadata": [chunks.og],
    "[project]/webapp/app/layout": [chunks.layout],
    "[project]/webapp/app/error": [chunks.layout],
    "[project]/webapp/app/not-found": [chunks.layout],
    "[project]/webapp/app/global-error": [chunks.layout],
    "[project]/webapp/app/umbrella/error": [chunks.layout],
    "[project]/webapp/app/umbrella/page": [chunks.layout, chunks.page],
  }
  fs.writeFileSync(
    path.join(distDir, "server/app/umbrella/page_client-reference-manifest.js"),
    `globalThis.__RSC_MANIFEST = globalThis.__RSC_MANIFEST || {}; globalThis.__RSC_MANIFEST["/umbrella/page"] = ${JSON.stringify(
      { moduleLoading: { prefix: "" }, clientModules: {}, entryCSSFiles: {}, entryJSFiles },
    )};`,
  )
  fs.writeFileSync(
    path.join(distDir, "server/app/umbrella/page/build-manifest.json"),
    JSON.stringify({ polyfillFiles: [], rootMainFiles: [chunks.runtime], pages: {} }),
  )
  return chunks
}

describe("product route bundle budgets", () => {
  it("counts the runtime, every layout on the route's path and the page, not sibling routes", () => {
    const files = collectRouteInitialFiles({
      route: "lend/markets/[marketId]/page",
      clientManifest: {
        entryJSFiles: {
          "[project]/app/layout": ["static/root.js"],
          "[project]/app/lend/layout": ["static/lend-layout.js"],
          "[project]/app/lend/markets/[marketId]/page": ["static/detail.js", "static/root.js"],
          "[project]/app/borrow/layout": ["static/borrow-layout.js"],
          "[project]/app/lend/page": ["static/lend-index.js"],
        },
      },
      routeBuildManifest: { rootMainFiles: ["static/runtime.js"] },
    })
    expect(files).toEqual(["static/runtime.js", "static/root.js", "static/lend-layout.js", "static/detail.js"])
  })

  it("reads entries named from the monorepo root, as every build names them", () => {
    const files = collectRouteInitialFiles({
      route: "lend/markets/[marketId]/page",
      clientManifest: {
        entryJSFiles: {
          "[project]/webapp/app/layout": ["static/root.js"],
          "[project]/webapp/app/lend/layout": ["static/lend-layout.js"],
          "[project]/webapp/app/lend/markets/[marketId]/page": ["static/detail.js"],
          "[project]/webapp/app/lend/page": ["static/lend-index.js"],
          "[project]/webapp/app/opengraph-image--metadata": ["static/og.js"],
        },
      },
      routeBuildManifest: { rootMainFiles: ["static/runtime.js"] },
    })
    expect(files).toEqual(["static/runtime.js", "static/root.js", "static/lend-layout.js", "static/detail.js"])
  })

  it("fails when the manifest names no entry for the page or the root layout", () => {
    const routeBuildManifest = { rootMainFiles: ["static/runtime.js"] }
    expect(() =>
      collectRouteInitialFiles({
        route: "umbrella/page",
        clientManifest: { entryJSFiles: { "[project]/webapp/app/layout": ["static/root.js"] } },
        routeBuildManifest,
      }),
    ).toThrow(/no entry for the page/)
    expect(() =>
      collectRouteInitialFiles({
        route: "umbrella/page",
        clientManifest: { entryJSFiles: { "[project]/webapp/app/umbrella/page": ["static/page.js"] } },
        routeBuildManifest,
      }),
    ).toThrow(/no entry for the root layout/)
    // The shape that passed every budget: entries the matcher did not recognize, so only the runtime counted.
    expect(() =>
      collectRouteInitialFiles({
        route: "umbrella/page",
        clientManifest: { entryJSFiles: { "[unknown]/umbrella/page": ["static/page.js"] } },
        routeBuildManifest,
      }),
    ).toThrow(/manifest shape may have changed/)
  })

  it("measures a real-shaped build: layout and page chunks count, once each (G-03)", () => {
    const distDir = fs.mkdtempSync(path.join(os.tmpdir(), "avana-route-budget-real-"))
    temporaryDirectories.push(distDir)
    const chunks = writeUmbrellaBuild(distDir)
    const [result] = runRouteBundleBudgets({ distDir, budgets: { "umbrella/page": 10 * 1024 * 1024 } })
    const gzipOf = (file: string) => gzipSync(fs.readFileSync(path.join(distDir, file)), { level: 9 }).byteLength
    // Runtime + layout + page; the Open Graph image's chunk is no part of the page.
    expect(result!.gzipBytes).toBe(gzipOf(chunks.runtime) + gzipOf(chunks.layout) + gzipOf(chunks.page))
    // The old matcher counted the runtime alone (about 10 KiB here), under a 50 KiB cap the real route is over.
    expect(() => runRouteBundleBudgets({ distDir, budgets: { "umbrella/page": 50 * 1024 } })).toThrow(
      /routes over budget:\s+umbrella\/page/,
    )
  })

  it("fails when a route's first-load JS exceeds its cap", () => {
    const distDir = fs.mkdtempSync(path.join(os.tmpdir(), "avana-route-budget-"))
    temporaryDirectories.push(distDir)
    const chunk = "static/chunks/big.js"
    fs.mkdirSync(path.join(distDir, "static/chunks"), { recursive: true })
    fs.writeFileSync(path.join(distDir, chunk), Array.from({ length: 4000 }, (_, i) => `v${i}=${i * 7919};`).join(""))
    fs.mkdirSync(path.join(distDir, "server/app/lend/page"), { recursive: true })
    fs.writeFileSync(
      path.join(distDir, "server/app/lend/page_client-reference-manifest.js"),
      `globalThis.__RSC_MANIFEST = {}; globalThis.__RSC_MANIFEST["/lend/page"] = ${JSON.stringify({
        entryJSFiles: { "[project]/app/layout": [], "[project]/app/lend/page": [chunk] },
      })};`,
    )
    fs.writeFileSync(
      path.join(distDir, "server/app/lend/page/build-manifest.json"),
      JSON.stringify({ rootMainFiles: [] }),
    )

    expect(() => runRouteBundleBudgets({ distDir, budgets: { "lend/page": 1024 } })).toThrow(/routes over budget/)
    expect(runRouteBundleBudgets({ distDir, budgets: { "lend/page": 10 * 1024 * 1024 } })).toHaveLength(1)
  })
})
