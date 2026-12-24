import { existsSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { allLocalIconSrcs, LOCAL_ICON_WIDTH } from "@/app/lib/local-asset-icons"

const ICON_DIRS = ["asset-icons", "stock-Icons"]

describe("local icon WebP variants", () => {
  it("has a file for every icon the warm-up loads", () => {
    const missing = allLocalIconSrcs().filter((src) => !existsSync(join(process.cwd(), "public", src.split("?")[0]!)))
    expect(missing).toEqual([])
  })

  // Fails when an icon is added without running `node scripts/generate-icon-variants.mjs`.
  it.each(ICON_DIRS)("every /%s PNG has its served size", (dir) => {
    const root = join(process.cwd(), "public", dir)
    const missing = readdirSync(root)
      .filter((file) => file.endsWith(".png"))
      .map((file) => join(root, `w${LOCAL_ICON_WIDTH}`, file.replace(/\.png$/, ".webp")))
      .filter((path) => !existsSync(path))
    expect(missing).toEqual([])
  })
})
