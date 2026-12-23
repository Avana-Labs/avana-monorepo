import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const nav = vi.hoisted(() => ({ pathname: "/earn" }))

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock("@/app/lib/web3/get-started-intent", () => ({ useGetStarted: () => vi.fn(), markGetStartedIntent: vi.fn() }))
vi.mock("@/app/lib/siwe/use-siwe-auth", () => ({ useSiweToken: () => null }))
vi.mock("@/app/lib/web3/wallet-gate", () => ({ useOptionalWalletGate: () => ({ modalOpen: false }) }))

import { NetworkNotice, NetworkNoticeSlot } from "../network-notice"
import { NetworkModeProvider } from "@/app/lib/network-mode/client"
import type { NetworkModeId } from "@/app/lib/network-mode/modes"

function renderSlot(mode: NetworkModeId) {
  return render(
    <NetworkModeProvider mode={mode}>
      <NetworkNoticeSlot />
    </NetworkModeProvider>,
  )
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_AVANA_SANDBOX_MODE", "1")
  vi.stubEnv("NEXT_PUBLIC_AVANA_HOSTED_BUILD", "")
  sessionStorage.clear()
  localStorage.clear()
  nav.pathname = "/earn"
})

afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
})

// Josue, 2 Dec 2026: every page's first line sits Umbrella's distance under the header. The notice strip carries the
// gap Umbrella used to add by hand, so pages need no offset of their own.
describe("the gap under the network notice", () => {
  it("/: Home keeps the wider gap at every width", () => {
    nav.pathname = "/"
    renderSlot("sandbox")
    expect(screen.getByTestId("network-notice-slot").className).toContain("mb-10 md:mb-6")
  })

  // MB3: on a phone the market lists' hero figures sat ~60px under the strip; since 23 Dec every page but Home opens
  // at that one height, detail pages, Portfolio, Umbrella and action pages too ("everything's down").
  it.each([
    "/earn",
    "/borrow",
    "/loop",
    "/loop/markets/x",
    "/earn/assets/x",
    "/borrow/collateral/x",
    "/portfolio",
    "/rewards",
    "/actions/lend/deposit",
    "/umbrella",
  ])("%s: a tighter gap below md only", (pathname) => {
    nav.pathname = pathname
    renderSlot("sandbox")
    const names = screen.getByTestId("network-notice-slot").className.split(/\s+/)
    expect(names).toEqual(expect.arrayContaining(["mb-4", "md:mb-6"]))
    expect(names).not.toContain("mb-10")
  })

  // MB6: on a phone an action flow is full screen with its own "Step 2 of 4" header; the strip sat above it.
  it("steps aside below lg in an action page's full-screen flow, and shows from lg", () => {
    nav.pathname = "/actions/loop/loop"
    render(
      <NetworkModeProvider mode="sandbox">
        <NetworkNoticeSlot fullScreenFlow />
      </NetworkModeProvider>,
    )
    const slot = screen.getByTestId("network-notice-slot")
    expect(slot.className).toContain("max-lg:hidden")
    expect(screen.getByTestId("network-notice")).toHaveTextContent("You're in Sandbox. All activity is simulated.")
  })

  it("stays on every other page at every width", () => {
    renderSlot("sandbox")
    expect(screen.getByTestId("network-notice-slot").className).not.toContain("hidden")
  })

  // S7-126 (Josue): at 375 the × dropped onto a third line of its own.
  it("keeps the close button beside the words, outside the part that wraps", () => {
    renderSlot("sandbox")
    const close = screen.getByRole("button", { name: "Dismiss" })
    const words = screen.getByRole("status").parentElement!
    expect(words.className).toContain("flex-wrap")
    expect(words.contains(close)).toBe(false)
    expect(close.parentElement!.className).not.toContain("flex-wrap")
  })

  it("/swap keeps its own layout", () => {
    nav.pathname = "/swap"
    renderSlot("sandbox")
    expect(screen.getByTestId("network-notice-slot").className).not.toContain("mb-10")
  })

  it("/ask shows no notice", () => {
    nav.pathname = "/ask"
    renderSlot("sandbox")
    expect(screen.queryByTestId("network-notice-slot")).toBeNull()
  })
})

// Escape only closes an open panel: it never dismisses the strip, with or without a panel open.
describe("Escape on the notice", () => {
  it("never closes the strip", () => {
    const onDismiss = vi.fn()
    render(<NetworkNotice mode="sandbox" onDismiss={onDismiss} />)
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))
    expect(onDismiss).not.toHaveBeenCalled()
    expect(screen.getByTestId("network-notice")).toBeTruthy()
  })
})
