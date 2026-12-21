// @vitest-environment jsdom

import { renderHook } from "@testing-library/react"
import { beforeEach, describe, expect, it } from "vitest"
import { useSteadyFigures } from "../use-steady-figures"

type Figures = { netValueUsd: number }

// Josue (17 Dec): "keeps flickering, $3,000, $4,000, $218,000 every time you refresh". Measured on a reload: $0.00,
// $698.50, $4,128.37, then $218,025.63 as the wallet, Lend and Borrow parts arrived.
describe("useSteadyFigures", () => {
  beforeEach(() => window.localStorage.clear())

  const mount = (scope: string | null, figures: Figures, settled: boolean) =>
    renderHook((props: { figures: Figures; settled: boolean }) => useSteadyFigures(scope, props.figures, props.settled), {
      initialProps: { figures, settled },
    })

  it("shows no figure while the parts arrive on a first visit, then the full one, once", () => {
    const view = mount("sepolia:0xaa", { netValueUsd: 0 }, false)
    const shown: (number | null)[] = [view.result.current?.netValueUsd ?? null]
    for (const partial of [698.5, 4_128.37]) {
      view.rerender({ figures: { netValueUsd: partial }, settled: false })
      shown.push(view.result.current?.netValueUsd ?? null)
    }
    view.rerender({ figures: { netValueUsd: 218_025.63 }, settled: true })
    shown.push(view.result.current?.netValueUsd ?? null)
    expect(shown).toEqual([null, null, null, 218_025.63])
  })

  it("paints the device's copy of the last full figure on the next visit and replaces it once", () => {
    mount("sepolia:0xaa", { netValueUsd: 218_025.63 }, true).unmount()
    const view = mount("sepolia:0xaa", { netValueUsd: 0 }, false)
    expect(view.result.current?.netValueUsd).toBe(218_025.63)
    view.rerender({ figures: { netValueUsd: 4_128.37 }, settled: false })
    expect(view.result.current?.netValueUsd).toBe(218_025.63)
    view.rerender({ figures: { netValueUsd: 218_100 }, settled: true })
    expect(view.result.current?.netValueUsd).toBe(218_100)
  })

  it("keeps this visit's full figure through a later refresh, and never shows another wallet's copy", () => {
    const view = mount("sepolia:0xaa", { netValueUsd: 500 }, true)
    view.rerender({ figures: { netValueUsd: 20 }, settled: false })
    expect(view.result.current?.netValueUsd).toBe(500)
    expect(mount("sepolia:0xbb", { netValueUsd: 0 }, false).result.current).toBeNull()
  })

  // Josue (21 Dec): the Sandbox showed $0.00 on a refresh until its sessions hydrated.
  it("keeps no device copy without one: the Sandbox shows nothing until settled, then holds this visit's figures", () => {
    const view = renderHook(
      (props: { figures: Figures; settled: boolean }) =>
        useSteadyFigures("sandbox", props.figures, props.settled, { keepCopy: false }),
      { initialProps: { figures: { netValueUsd: 0 }, settled: false } },
    )
    expect(view.result.current).toBeNull()
    view.rerender({ figures: { netValueUsd: 1_030_578.96 }, settled: true })
    expect(view.result.current?.netValueUsd).toBe(1_030_578.96)
    view.rerender({ figures: { netValueUsd: 0 }, settled: false })
    expect(view.result.current?.netValueUsd).toBe(1_030_578.96)
    expect(window.localStorage.length).toBe(0)
  })

  it("leaves a page without a wallet as it is", () => {
    expect(mount(null, { netValueUsd: 0 }, false).result.current).toEqual({ netValueUsd: 0 })
  })
})
