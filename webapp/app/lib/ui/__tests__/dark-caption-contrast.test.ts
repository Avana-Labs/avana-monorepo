import { describe, expect, it } from "vitest"
import { TABLE_CELL_CAPTION, TABLE_CELL_SECONDARY } from "../table-row-hover"
import { LIST_CAPTION_CLASS, TABLE_CAPTION_CLASS } from "../type-scale"

const linear = (channel: number) => {
  const c = channel / 255
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}
const luminance = (grey: number) => linear(grey)
const contrast = (a: number, b: number) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}
/** White at `alpha` over a grey background, as one grey. */
const whiteOver = (alpha: number, grey: number) => Math.round(grey + alpha * (255 - grey))

// The dark page (#121212) and its cards (#1C1C1C).
const SURFACES = [0x12, 0x1c]

describe("dark mode secondary lines", () => {
  it.each([
    ["TABLE_CELL_SECONDARY", TABLE_CELL_SECONDARY],
    ["TABLE_CELL_CAPTION", TABLE_CELL_CAPTION],
    ["TABLE_CAPTION_CLASS", TABLE_CAPTION_CLASS],
    ["LIST_CAPTION_CLASS", LIST_CAPTION_CLASS],
  ])("%s reads at 4.5:1 or more", (_name, className) => {
    const alpha = Number(/dark:text-white\/(\d+)/.exec(className)?.[1]) / 100
    expect(alpha).toBeGreaterThan(0)
    for (const surface of SURFACES) expect(contrast(whiteOver(alpha, surface), surface)).toBeGreaterThanOrEqual(4.5)
  })
})
