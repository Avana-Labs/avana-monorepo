import { readdirSync, readFileSync } from "node:fs"
import { join, relative, resolve } from "node:path"
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { translate } from "@/app/lib/i18n/translations"

// 23 Dec QA: Borrow's Trending arrows read "Previous explore" / "Next explore" in every language: the labels were
// passed to CarouselArrowButtons as plain strings. Every caller now hands it t()'s words, and its own defaults
// are translated.

vi.mock("@/app/lib/i18n/use-translation", () => ({
  useTranslation: () => ({ t: (key: string) => translate("DE", key), language: "DE" }),
}))

const { CarouselArrowButtons } = await import("@/app/components/carousel-arrow-buttons")

const APP = resolve(__dirname, "../..")

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === "node_modules" || entry.name === "__tests__" || entry.name.startsWith(".")) return []
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return entry.name.endsWith(".tsx") ? [path] : []
  })
}

afterEach(cleanup)

describe("carousel arrow labels", () => {
  it("no caller passes an untranslated literal", () => {
    const literal = /\b(?:prevLabel|nextLabel)=(?:"[^"]*"|\{\s*["'`])/
    const offenders = sourceFiles(APP).filter((file) => literal.test(readFileSync(file, "utf8")))
    expect(offenders.map((file) => relative(APP, file))).toEqual([])
  })

  it("the arrows' own defaults read the viewer's language", () => {
    render(<CarouselArrowButtons canPrev canNext onPrev={() => {}} onNext={() => {}} />)
    expect(screen.getByRole("button", { name: translate("DE", "Previous") })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: translate("DE", "Next") })).toBeInTheDocument()
    expect(translate("DE", "Previous")).not.toBe("Previous")
  })

  it("Borrow's Trending arrows have their words in every language", () => {
    for (const lang of ["DE", "FR", "JA", "AR"] as const) {
      expect(translate(lang, "Previous explore")).not.toBe("Previous explore")
      expect(translate(lang, "Next explore")).not.toBe("Next explore")
    }
  })
})
