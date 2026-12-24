// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { installHiddenViewTransitionGuard } from "../view-transition-guard"

type DocProto = { startViewTransition?: unknown }
const proto = Document.prototype as DocProto
let visibility: DocumentVisibilityState = "visible"

beforeEach(() => {
  visibility = "visible"
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility)
})
afterEach(() => {
  vi.restoreAllMocks()
  delete proto.startViewTransition
})

// UX11 (Josue, 5 Dec): "Transition was aborted because of invalid state. Document hidden" surfaced as an error.
describe("the hidden-tab view transition guard", () => {
  it("lets a visible tab start its view transition as before", () => {
    const native = vi.fn(() => "transition")
    proto.startViewTransition = native
    installHiddenViewTransitionGuard(document)
    expect(document.startViewTransition({ update: () => undefined })).toBe("transition")
    expect(native).toHaveBeenCalledTimes(1)
  })

  it("refuses at the start while the tab is hidden, so React applies the update without an animation", () => {
    const native = vi.fn(() => "transition")
    proto.startViewTransition = native
    installHiddenViewTransitionGuard(document)
    visibility = "hidden"
    expect(() => document.startViewTransition({ update: () => undefined })).toThrow(DOMException)
    expect(native).not.toHaveBeenCalled()
  })

  // Every menu click took a picture of the whole page to animate nothing (24 Dec).
  it("skips React's transition when nothing moves, and keeps the slides and the row-to-page morphs", () => {
    const native = vi.fn(() => "transition")
    proto.startViewTransition = native
    installHiddenViewTransitionGuard(document)
    const start = (types: string[] | null) => document.startViewTransition({ update: () => undefined, types } as never)
    expect(() => start(null)).toThrow(DOMException)
    expect(() => start([])).toThrow(DOMException)
    expect(native).not.toHaveBeenCalled()
    expect(start(["nav-forward"])).toBe("transition")
    const row = document.body.appendChild(document.createElement("div"))
    row.setAttribute("style", "view-transition-name: morph-title")
    expect(start(null)).toBe("transition")
    row.remove()
  })

  it("wraps once, and leaves a browser without view transitions alone", () => {
    installHiddenViewTransitionGuard(document)
    expect(proto.startViewTransition).toBeUndefined()
    const native = vi.fn()
    proto.startViewTransition = native
    installHiddenViewTransitionGuard(document)
    const once = proto.startViewTransition
    installHiddenViewTransitionGuard(document)
    expect(proto.startViewTransition).toBe(once)
  })
})
