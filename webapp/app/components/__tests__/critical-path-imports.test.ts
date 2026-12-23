import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const root = resolve(__dirname, "../../..")
const read = (rel: string) => readFileSync(resolve(root, rel), "utf8")

describe("critical-path import guardrails", () => {
  it("keeps framer-motion off the tab indicator", () => {
    const tabs = read("app/components/tab-primitives.tsx")
    expect(tabs).not.toMatch(/framer-motion/)
    expect(read("app/components/action-page/action-workspace-tabs.tsx")).not.toMatch(/cssOnly/)
  })

  it("keeps the layout / header off wallet SDK, Convex, and Radix menus", () => {
    const header = read("app/components/header.tsx")
    expect(header).not.toMatch(/framer-motion|connectkit|wagmi|@radix-ui\/react-dropdown-menu/)
    expect(header).toMatch(/site-chrome\/desktop-header/)
    // The desktop header renders plain triggers; each panel's Radix code loads on intent.
    for (const file of [
      "desktop-header.tsx",
      "deferred-panels.tsx",
      "chrome-triggers.tsx",
      "network-switch.tsx",
      "unread-notifications.tsx",
    ]) {
      const source = read(`app/components/site-chrome/${file}`)
      expect(source).not.toMatch(/@radix-ui|from ["']radix-ui["']|from ["']convex\/react["']|connectkit|wagmi/)
    }
    const layout = read("app/layout.tsx")
    expect(layout).not.toMatch(/from ["']convex\/react["']/)
    expect(layout).not.toMatch(/from ["']wagmi["']/)
    // F1, V1: the preloaded variable font paints once at its weight, never swapped in late: an inline @font-face from
    // the stable /fonts path (lib/fonts/diatype.ts), with no next/font chunk a deploy race can leave missing.
    expect(layout).toContain("diatypeFontFaceCss")
    expect(layout).toContain("<DiatypePreload />")
    expect(read("app/lib/fonts/diatype-preload.tsx")).toMatch(/preload\(DIATYPE_FONT_URL, \{ as: "font"/)
    expect(read("app/lib/fonts/diatype.ts")).toMatch(/font-display:block/)
  })

  it("tree-shakes icon barrels via optimizePackageImports", () => {
    const config = read("next.config.mjs")
    expect(config).toMatch(/optimizePackageImports/)
    expect(config).toMatch(/@hugeicons\/react/)
    expect(config).toMatch(/@hugeicons\/core-free-icons/)
    expect(config).toMatch(/productionBrowserSourceMaps/)
  })

  it("keeps the guest home entry off the session/Convex workspace graph", () => {
    const home = read("app/components/home-page-client.tsx")
    // React.lazy: next/dynamic lists a server-rendered component's chunks with its caller, which shipped the whole
    // workspace runtime to every guest.
    expect(home).toMatch(/lazy\(/)
    expect(home).not.toMatch(/next\/dynamic/)
    expect(home).toMatch(/home-page-workspace-runtime/)
    expect(home).not.toMatch(/from ["']@\/app\/components\/home-page-workspace-runtime["']/)
    expect(home).not.toMatch(/avana-sessions-provider/)
    expect(home).not.toMatch(/from ["']convex\/react["']/)
  })
})
