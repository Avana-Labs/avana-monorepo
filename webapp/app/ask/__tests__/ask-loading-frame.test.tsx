import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import type { ReactNode } from "react"
import { cleanup, render } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("../components/ask-ai-side-panel", () => ({ AskAISidePanel: () => null, AskAIPositionChip: () => null, AskAISettingsMenu: () => null, ASK_AI_COMPOSE_EVENT: "ask-ai:compose", ASK_AI_OPEN_SETTINGS_EVENT: "ask-ai:open-settings" }))
vi.mock("next/navigation", () => ({
  useRouter: () => ({ prefetch: vi.fn(), push: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))
// The network notice under the phones' header has its own tests.
vi.mock("@/app/components/network-mode/network-notice", () => ({ NetworkNoticeSlot: () => null }))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (text: string) => text }) }))
vi.mock("@/app/lib/siwe/use-siwe-auth", () => ({ useHydrated: () => false }))
vi.mock("../ask-ai-convex-boundary", () => ({
  AskAIConvexBoundary: ({ children }: { children: ReactNode }) => <>{children}</>,
}))
// The chat runtime stays out: before hydration the page draws its loading body.
vi.mock("../ask-ai-page-client", () => ({ AskAIPageClient: () => null }))

import AskAILoading from "../loading"
import { AskPageClient } from "../ask-page-client"
import { ASK_AI_MAIN_CLASS, ASK_AI_ROOT_CLASS } from "../components/ask-ai-frame"

afterEach(cleanup)

/** The frame's boxes: the root, the phones' header and its three parts, and the body's main. */
function frame(root: Element) {
  const header = root.querySelector("header")!
  const [home, title, close] = Array.from(header.children)
  return {
    root: root.className,
    header: header.className,
    home: home!.className,
    title: title!.className,
    titleContent: title!.firstElementChild!.className,
    close: close!.className,
    main: root.querySelector("main")!.className,
  }
}

// T1 (3 Dec 2026): the /ask loading route is the page's frame before its data. Its body sat 24px taller than the page's
// on desktop (it subtracted the phones' 56px header, not the site header's 80px), so the centered greeting and composer
// dropped 12px when the page replaced it.
describe("Ask AI loading frame", () => {
  it("draws the page's frame: root, phones' header and the body under it", () => {
    const loading = frame(render(<AskAILoading />).container.firstElementChild!)
    cleanup()
    const page = frame(render(<AskPageClient />).container.firstElementChild!)

    expect(loading).toEqual(page)
    expect(loading.root).toBe(ASK_AI_ROOT_CLASS)
    expect(loading.main).toBe(ASK_AI_MAIN_CLASS)
  })

  it("fills the screen under the site header on desktop and under its own header on phones", () => {
    // Phones: what the root's 100dvh leaves under the header and the network notice (#19).
    expect(ASK_AI_ROOT_CLASS).toMatch(/(^| )max-lg:h-\[100dvh\]( |$)/)
    expect(ASK_AI_MAIN_CLASS).toMatch(/(^| )flex-1( |$)/)
    // Desktop: the room the window-tall site chrome leaves, so a Sandbox notice under the header no longer pushes the
    // thread list's footer card under the footer (SW5).
    expect(ASK_AI_MAIN_CLASS).toMatch(/(^| )lg:flex-1( |$)/)
    expect(ASK_AI_MAIN_CLASS).toMatch(/(^| )lg:h-auto( |$)/)
    expect(ASK_AI_ROOT_CLASS).toMatch(/(^| )lg:flex-1( |$)/)
    const chromeSource = readFileSync(resolve(__dirname, "../../components/conditional-site-chrome.tsx"), "utf8")
    expect(chromeSource).toContain('fillsWindow && "lg:h-[100dvh]"')
    // The loaded page's main is the same constant.
    const pageSource = readFileSync(resolve(__dirname, "../ask-ai-page-client.tsx"), "utf8")
    expect(pageSource).toContain("<main className={ASK_AI_MAIN_CLASS}>")
  })

  it("reserves the suggestion chips' 34px rows", () => {
    const { container } = render(<AskAILoading />)
    const chips = container.querySelector('[data-testid="ask-ai-empty-thread-skeleton"]')!.nextElementSibling!
      .lastElementChild!
    expect(chips.children.length).toBe(5)
    for (const chip of Array.from(chips.children)) expect(chip.className).toMatch(/\bh-\[34px\]/)
  })
})
