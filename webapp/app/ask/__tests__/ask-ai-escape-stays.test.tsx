import { act, cleanup, render } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"

const router = vi.hoisted(() => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }))

vi.mock("next/navigation", () => ({
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams("return=/borrow"),
  usePathname: () => "/ask",
}))
vi.mock("next/dynamic", () => ({
  default: () =>
    function AskAIPage() {
      return <textarea data-ask-ai-composer aria-label="composer" />
    },
}))
vi.mock("../ask-ai-page-client", () => ({ AskAIPageClient: () => null }))
vi.mock("../ask-ai-convex-boundary", () => ({ AskAIConvexBoundary: ({ children }: { children: ReactNode }) => <>{children}</> }))
vi.mock("../components/ask-ai-frame", () => ({ ASK_AI_ROOT_CLASS: "", AskAIMobileNotice: () => null }))
vi.mock("@/app/lib/siwe/use-siwe-auth", () => ({ useHydrated: () => true }))

import { AskPageClient } from "../ask-page-client"

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const press = (key: string) => {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })
  act(() => void document.body.dispatchEvent(event))
  return event
}

describe("Ask AI's page keys", () => {
  it("never leaves the page on Escape", () => {
    const back = vi.spyOn(window.history, "go")
    render(<AskPageClient />)
    const escape = press("Escape")
    expect(escape.defaultPrevented).toBe(false)
    expect(router.push).not.toHaveBeenCalled()
    expect(router.back).not.toHaveBeenCalled()
    expect(back).not.toHaveBeenCalled()
    back.mockRestore()
  })

  it("focuses the input on /", () => {
    const { getByLabelText } = render(<AskPageClient />)
    const slash = press("/")
    expect(slash.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(getByLabelText("composer"))
  })
})
