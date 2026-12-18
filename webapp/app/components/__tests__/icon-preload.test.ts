import { existsSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { FIRST_SCREEN_ICONS, iconPreloadHrefs } from "../icon-preload"

describe("iconPreloadHrefs", () => {
  it("matches the rendered icon URL (versioned) and every file exists", () => {
    for (const page of Object.keys(FIRST_SCREEN_ICONS) as (keyof typeof FIRST_SCREEN_ICONS)[]) {
      for (const href of iconPreloadHrefs(page)) {
        expect(href).toMatch(/^\/asset-icons\/w(64|128)\/[a-z0-9]+\.webp\?v=\d+$/)
        expect(existsSync(path.join(process.cwd(), "public", href.split("?")[0]))).toBe(true)
      }
    }
  })
})
