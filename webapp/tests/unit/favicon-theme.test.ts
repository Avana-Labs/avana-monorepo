import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const WEBAPP = resolve(__dirname, "../..")
const read = (path: string) => readFileSync(resolve(WEBAPP, path), "utf8").replace(/\r\n/g, "\n")

/** The root layout's `icons` metadata block, as written. */
function iconsBlock() {
  const layout = read("app/layout.tsx")
  const start = layout.indexOf("icons: {")
  expect(start, "app/layout.tsx sets metadata.icons").toBeGreaterThan(-1)
  return layout.slice(start, layout.indexOf("\n  },", start))
}

// Josue, 23 Dec 2026: the browser tab shows the bare Avana mark filling its square, black on a light browser and white
// on a dark one; the SVG's own prefers-color-scheme picks. The home-screen icon keeps the white mark on brand cyan.
describe("the tab's favicon", () => {
  it("is the one SVG, never the cyan home-screen PNGs", () => {
    const icons = iconsBlock()
    const tab = /icon: \[([^\]]*)\]/.exec(icons)?.[1] ?? ""
    expect(tab).toContain('url: "/favicon.svg"')
    expect(tab).toContain('type: "image/svg+xml"')
    expect(tab).not.toMatch(/icon-(192|512)\.png/)
    // The home screen keeps its square cyan icon.
    expect(/apple: \[([^\]]*)\]/.exec(icons)?.[1]).toContain('url: "/icon-192.png"')
    // No app/ icon file that Next would put before it.
    for (const file of ["app/favicon.ico", "app/icon.png", "app/icon.svg"]) {
      expect(() => readFileSync(resolve(WEBAPP, file)), file).toThrow()
    }
  })

  it("draws the bare mark, black by default and white when the browser is dark", () => {
    const svg = read("public/favicon.svg")
    expect(svg.startsWith("<svg")).toBe(true)
    expect(svg).toContain('viewBox="0 0 128 128"')
    // The mark is a mask over one full-square fill: its colour is the only colour in the file.
    expect(svg).toMatch(/<rect width="128" height="128" mask="url\(#m\)"\s*\/>/)
    expect(svg).toMatch(/<image width="128" height="128"/)
    const style = /<style>([\s\S]*?)<\/style>/.exec(svg)?.[1] ?? ""
    const dark = /@media \(prefers-color-scheme:\s*dark\)\s*\{([\s\S]*)\}/.exec(style)
    expect(dark, "a dark-scheme rule").not.toBeNull()
    expect(style.slice(0, dark!.index)).toMatch(/rect\s*\{\s*fill:\s*#000\s*\}/)
    expect(dark![1]).toMatch(/rect\s*\{\s*fill:\s*#fff\s*\}/)
    // Bare: no brand-cyan tile behind the mark.
    expect(svg.toLowerCase()).not.toContain("#01aacf")
    expect(svg.match(/<rect\b/g)).toHaveLength(1)
  })
})
