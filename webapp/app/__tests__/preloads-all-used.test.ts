import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"

// QA, 23 Dec, production: "…was preloaded using link preload but not used within a few seconds from the window's load
// event" for 3lrd3hi3s0vrc.js and 3_lxtid2etg30.js (Portfolio), two chunks on Activity and 07pv37_i8xnoi.css (any page
// that prefetched "/"). The JS came from server-rendered next/dynamic (it preloads every file its manifest lists for
// the import, next/dist/shared/lib/lazy-dynamic/preload-chunks.js, used or not); the CSS from the network badge's CSS
// module, the one stylesheet only the Trade page had, hinted by every prefetch of "/".

const source = (path: string) => readFileSync(resolve(__dirname, "..", path), "utf8")

describe("every preload the server writes is used", () => {
  it("server-rendered split components load through React.lazy, not a server-rendered next/dynamic", () => {
    for (const path of [
      "portfolio-2/portfolio-2-content.tsx",
      "activity/activity-page-content.tsx",
      "components/avana-session-providers.tsx",
      "components/product-runtime-providers.tsx",
      "components/onboarding/onboarding-gate.tsx",
      "components/action-page/action-page-client.tsx",
      "umbrella/sandbox-umbrella-boundary.tsx",
    ]) {
      const file = source(path)
      expect(file, path).not.toMatch(/from "next\/dynamic"/)
      expect(file, path).toMatch(/\blazy\(/)
    }
  })

  it("the network badge's styles are in the global stylesheet, so a prefetch of Trade hints no new stylesheet", () => {
    expect(source("components/network-badge.tsx")).not.toMatch(/\.module\.css/)
    const globals = source("globals.css")
    for (const name of ["network-badge", "network-badge-compact", "network-badge-icon", "network-badge-sparkle-one"]) {
      expect(globals).toContain(`.${name}`)
    }
    expect(globals).toContain("@keyframes network-badge-sparkle")
  })
})
