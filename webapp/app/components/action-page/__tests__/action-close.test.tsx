import { renderHook } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

const router = vi.hoisted(() => ({ back: vi.fn(), push: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => router }))
vi.mock("@/app/lib/action-system/action-links", () => ({ actionLinkState: () => ({ return: "/earn/sandbox/usdc" }) }))

import { useActionClose } from "../action-close"

function historyOf(...urls: string[]) {
  Object.defineProperty(window, "navigation", {
    configurable: true,
    value: { currentEntry: { index: urls.length - 1 }, entries: () => urls.map((url) => ({ url: `${window.location.origin}${url}` })) },
  })
}

afterEach(() => {
  vi.clearAllMocks()
  Reflect.deleteProperty(window, "navigation")
})

// X then the browser's Back must leave for the page before the action, never reopen the form with its old amount.
describe("closing a full action page", () => {
  it("steps back to the page it was opened from when that is the page before", () => {
    historyOf("/earn", "/earn/sandbox/usdc", "/earn/sandbox/usdc?action=deposit")
    renderHook(() => useActionClose("/earn/sandbox/usdc"))
      .result.current()
    expect(router.back).toHaveBeenCalledOnce()
    expect(router.push).not.toHaveBeenCalled()
  })

  it("opens the page it was opened from when another page came before", () => {
    historyOf("/borrow", "/earn/sandbox/usdc?action=deposit")
    renderHook(() => useActionClose("/earn/sandbox/usdc"))
      .result.current()
    expect(router.push).toHaveBeenCalledWith("/earn/sandbox/usdc", expect.anything())
    expect(router.back).not.toHaveBeenCalled()
  })

  it("opens it where the browser does not list its history", () => {
    renderHook(() => useActionClose("/earn/sandbox/usdc"))
      .result.current()
    expect(router.push).toHaveBeenCalledOnce()
  })
})
