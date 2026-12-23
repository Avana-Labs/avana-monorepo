import { readFileSync, readdirSync } from "node:fs"
import { join, resolve } from "node:path"
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { UmbrellaMobileSidebarSheet } from "@/app/umbrella/_detail/UmbrellaMobileSidebarSheet"

vi.mock("@/app/umbrella/_detail/UmbrellaSidebar", () => ({ UmbrellaSidebar: () => <div>form</div> }))

afterEach(cleanup)

const root = resolve(__dirname, "../../..")
const FULL_HEIGHT = /\b(?:max-md:|max-sm:|sm:max-md:)?(?:h|min-h)-(?:screen|dvh|\[100d?vh\]|\[100svh\])/

function sources(directory: string): string[] {
  return readdirSync(join(root, directory), { withFileTypes: true }).flatMap((entry) => {
    const path = `${directory}/${entry.name}`
    if (entry.isDirectory()) return entry.name === "__tests__" || entry.name === "node_modules" ? [] : sources(path)
    return entry.name.endsWith(".tsx") ? [path] : []
  })
}

// S7-117 (P0): Umbrella's actions covered the whole phone through a `fullScreenOnMobile` option of the shared dialog.
describe("no pop-up covers a phone", () => {
  // It opens at 60% at most; only the visitor's drag on its grabber takes it to the full screen (Josue, 23 Dec).
  it("the shared dialog is the app's bottom sheet, opening at 60% of the screen at most", () => {
    render(
      <Dialog open>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>Pick</DialogTitle>
        </DialogContent>
      </Dialog>,
    )
    const dialog = screen.getByRole("dialog")
    expect(dialog).toHaveClass("app-sheet")
    expect(dialog.className).not.toMatch(FULL_HEIGHT)
    const css = readFileSync(join(root, "app/globals.css"), "utf8")
    expect(css).toMatch(/\.app-sheet \{[^}]*max-height: var\(--app-sheet-max, 60dvh\) !important;/)
    expect(css).not.toContain("fullscreen")
  })

  it("Umbrella's actions open in that sheet", () => {
    render(
      <UmbrellaMobileSidebarSheet
        open
        onOpenChange={() => undefined}
        marketId="gho"
        onMarketChange={() => undefined}
        initialTab="stake"
        sessionKey={0}
      />,
    )
    const dialog = screen.getByRole("dialog")
    expect(dialog).toHaveClass("app-sheet")
    expect(dialog.className).not.toMatch(FULL_HEIGHT)
  })

  it("no dialog anywhere asks for the full height, and the full-screen option is gone", () => {
    const files = [...sources("app"), ...sources("components")]
    const offenders = files.filter((path) => {
      const source = readFileSync(join(root, path), "utf8")
      if (/fullScreenOnMobile/.test(source)) return true
      return (source.match(/<DialogContent[\s\S]*?>/g) ?? []).some((tag) => FULL_HEIGHT.test(tag))
    })
    expect(offenders).toEqual([])
  })
})
