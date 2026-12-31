import type { AnchorHTMLAttributes } from "react"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

const switchTo = vi.hoisted(() => vi.fn())
vi.mock("@/app/lib/network-mode/use-switch-network-mode", () => ({ useSwitchNetworkMode: () => ({ switchTo, retry: vi.fn() }) }))
vi.mock("@/app/lib/siwe/use-siwe-auth", () => ({ useSiweAuth: () => ({ isSignedIn: false }), useHydrated: () => true }))
vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
}))
vi.mock("next/link", () => ({
  default: ({ prefetch: _prefetch, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { prefetch?: unknown }) => (
    <a {...props} />
  ),
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (text: string) => text }) }))
vi.mock("@/app/components/lazy-search-command", () => ({ LazySearchCommand: () => null, LazySearchCommandIconOnly: () => null }))
vi.mock("@/app/components/wallet-control", () => ({ WalletControl: () => null }))
vi.mock("@/app/components/site-chrome/deferred-panels", () => ({
  DeferredLanguageMenu: () => null,
  RouterApprovalsWarmer: () => null,
  NotificationsButton: () => null,
}))
vi.mock("@/app/components/theme-provider", () => ({ useTheme: () => ({ resolvedTheme: "light", setTheme: vi.fn() }) }))
vi.mock("@/app/components/display-preferences", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/components/display-preferences")>()),
  useLocaleDisplayPreferences: () => ({ language: "EN", currency: "USD", setLanguage: vi.fn(), setCurrency: vi.fn() }),
}))
import { NetworkModeSwitch, networkSwitchTabs } from "@/app/components/site-chrome/network-switch"
import { beginNetworkSwitch, finishNetworkSwitch, NetworkModeProvider } from "@/app/lib/network-mode/client"
import { availableNetworkModes } from "@/app/lib/network-mode/modes"

afterEach(() => {
  cleanup()
  finishNetworkSwitch()
  switchTo.mockReset()
  vi.unstubAllEnvs()
})

describe("network switch tabs", () => {

  it("are Sandbox and Sepolia in the Sepolia build and in a hosted one, neither listing Anvil", () => {
    for (const hosted of ["", "1"]) {
      vi.stubEnv("NEXT_PUBLIC_AVANA_HOSTED_BUILD", hosted)
      vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "11155111")
      expect(networkSwitchTabs().map((tab) => [tab.id, tab.label])).toEqual([
        ["sandbox", "Sandbox"],
        ["ethereum-sepolia", "Sepolia"],
      ])
      expect(availableNetworkModes().map((mode) => mode.id)).not.toContain("anvil")
    }
  })

  it("offer Anvil only in a developer build on the local chain, its one deployment", () => {
    vi.stubEnv("NEXT_PUBLIC_AVANA_HOSTED_BUILD", "")
    vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "31337")
    expect(networkSwitchTabs().map((tab) => [tab.id, tab.label])).toEqual([
      ["sandbox", "Sandbox"],
      ["anvil", "Anvil"],
    ])
  })
})

describe("a press while a switch is still loading", () => {
  const pressTwice = (last: "Sandbox" | "Sepolia") => {
    vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "11155111")
    const tree = (mode: "sandbox" | "ethereum-sepolia") => (
      <NetworkModeProvider mode={mode}>
        <NetworkModeSwitch />
      </NetworkModeProvider>
    )
    const { rerender } = render(tree("sandbox"))
    act(() => void beginNetworkSwitch("ethereum-sepolia", "sandbox"))
    fireEvent.click(screen.getByRole("radio", { name: "Sandbox" }))
    if (last === "Sepolia") fireEvent.click(screen.getByRole("radio", { name: "Sepolia" }))
    expect(switchTo).not.toHaveBeenCalled()
    expect(screen.getByRole("radio", { name: last })).toHaveAttribute("aria-checked", "true")
    rerender(tree("ethereum-sepolia"))
    act(() => finishNetworkSwitch())
  }

  it("runs once that switch lands", () => {
    pressTwice("Sandbox")
    expect(switchTo.mock.calls).toEqual([["sandbox"]])
  })

  it("is dropped when the next press goes back to the network on its way", () => {
    pressTwice("Sepolia")
    expect(switchTo).not.toHaveBeenCalled()
  })
})
