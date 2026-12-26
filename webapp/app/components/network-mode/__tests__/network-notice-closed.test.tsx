import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => "/earn",
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock("@/app/lib/web3/get-started-intent", () => ({ useGetStarted: () => vi.fn(), markGetStartedIntent: vi.fn() }))
vi.mock("@/app/lib/siwe/use-siwe-auth", () => ({ useSiweToken: () => null }))
vi.mock("@/app/lib/web3/wallet-gate", () => ({ useOptionalWalletGate: () => ({ modalOpen: false }) }))

import { NetworkNoticeSlot } from "../network-notice"
import { NetworkModeProvider } from "@/app/lib/network-mode/client"
import type { NetworkModeId } from "@/app/lib/network-mode/modes"
import {
  NETWORK_NOTICE_CLOSED_ATTRIBUTE,
  NETWORK_NOTICE_CLOSED_STORAGE_KEY,
  networkNoticeClosedBootstrapScript,
} from "@/app/lib/network-mode/notice-closed"

const slot = (mode: NetworkModeId) =>
  render(
    <NetworkModeProvider mode={mode}>
      <NetworkNoticeSlot />
    </NetworkModeProvider>,
  )

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_AVANA_SANDBOX_MODE", "1")
  vi.stubEnv("NEXT_PUBLIC_AVANA_HOSTED_BUILD", "")
  localStorage.clear()
  document.documentElement.removeAttribute(NETWORK_NOTICE_CLOSED_ATTRIBUTE)
})
afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
})

describe("the network notice, once closed", () => {
  it("stays closed for that network after a reload, and the other network keeps its own", () => {
    const first = slot("sandbox")
    expect(screen.getAllByTestId("network-notice")).toHaveLength(1)
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }))
    expect(screen.queryByTestId("network-notice")).toBeNull()
    expect(JSON.parse(localStorage.getItem(NETWORK_NOTICE_CLOSED_STORAGE_KEY) ?? "[]")).toEqual(["sandbox"])
    expect(document.documentElement.getAttribute(NETWORK_NOTICE_CLOSED_ATTRIBUTE)).toBe("sandbox")
    first.unmount()

    const reloaded = slot("sandbox")
    expect(screen.queryByTestId("network-notice")).toBeNull()
    reloaded.unmount()

    slot("ethereum-sepolia")
    expect(screen.getAllByTestId("network-notice")).toHaveLength(1)
  })

  it("keeps its room on the page it was closed on, and takes none after a reload", () => {
    const height = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(41)
    const first = slot("sandbox")
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }))
    const band = screen.getByTestId("network-notice-slot").querySelector<HTMLElement>("[aria-hidden]")
    expect(band?.style.height).toBe("41px")
    first.unmount()

    slot("sandbox")
    expect(screen.getByTestId("network-notice-slot").querySelector("[aria-hidden]")).toBeNull()
    height.mockRestore()
  })

  it("is marked on the page before it paints", () => {
    localStorage.setItem(NETWORK_NOTICE_CLOSED_STORAGE_KEY, JSON.stringify(["sandbox", "ethereum-sepolia"]))
    new Function(networkNoticeClosedBootstrapScript())()
    expect(document.documentElement.getAttribute(NETWORK_NOTICE_CLOSED_ATTRIBUTE)).toBe("sandbox ethereum-sepolia")
  })
})
