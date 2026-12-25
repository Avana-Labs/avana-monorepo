import { cleanup, renderHook } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { accountPanelCarried, useCarriedAccountPanel } from "../account-panel-carry"

afterEach(cleanup)

const control = (open: boolean) => renderHook(() => useCarriedAccountPanel("desktop", open, vi.fn()))

describe("the account panel when the wallet's own control replaces the header's", () => {
  it("is carried while open, until the new control has taken it", () => {
    control(true).unmount()
    expect(accountPanelCarried("desktop")).toBe(true)
    expect(accountPanelCarried("mobile")).toBe(false)
    control(true)
    expect(accountPanelCarried("desktop")).toBe(false)
  })

  it("is not carried when closed, or closed as its control goes (Log out)", () => {
    control(false).unmount()
    expect(accountPanelCarried("desktop")).toBe(false)
    const view = control(true)
    view.result.current(false)
    view.unmount()
    expect(accountPanelCarried("desktop")).toBe(false)
  })
})
