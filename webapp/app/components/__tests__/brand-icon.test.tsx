import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { BrandIcon } from "../brand-logo"
import { MobileHeaderBrand } from "../header-brand"

afterEach(cleanup)

describe("the header's Avana icon", () => {
  it("is the purple icon file in the light theme and the white one in the dark", () => {
    const { container } = render(<BrandIcon />)
    const purple = screen.getByTestId("brand-icon")
    expect(purple.getAttribute("src")).toMatch(/^\/avana-icon-purple\.svg\?v=/)
    expect(purple).toHaveClass("h-8", "dark:hidden")
    expect(purple).toHaveAttribute("alt", "Avana logo")
    const white = container.querySelector('img[src^="/avana-icon-white.svg"]')
    expect(white).toHaveClass("hidden", "dark:block")
    expect(white).toHaveAttribute("aria-hidden")
  })

  it("is purple on a phone too, never forced black", () => {
    render(<MobileHeaderBrand />)
    expect(screen.getByTestId("brand-icon").className).not.toMatch(/brightness/)
  })

  it("draws in Avana purple and white, cropped to the icon", () => {
    const file = (name: string) => readFileSync(join(process.cwd(), "public", name), "utf8")
    expect(file("avana-icon-purple.svg")).toContain('fill="#978EFF"')
    expect(file("avana-icon-white.svg")).toContain('fill="#FFFFFF"')
    for (const name of ["avana-icon-purple.svg", "avana-icon-white.svg"]) expect(file(name)).toContain('viewBox="917 108 1166 1287"')
  })
})
