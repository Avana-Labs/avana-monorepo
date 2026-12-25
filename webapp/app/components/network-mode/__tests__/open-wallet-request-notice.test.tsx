import { act, cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => "/actions/swap",
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock("@/app/lib/web3/get-started-intent", () => ({ useGetStarted: () => vi.fn(), markGetStartedIntent: vi.fn() }))
vi.mock("@/app/lib/siwe/use-siwe-auth", () => ({ useSiweToken: () => null }))
vi.mock("@/app/lib/web3/wallet-gate", () => ({ useOptionalWalletGate: () => ({ modalOpen: false }) }))

import { NetworkNoticeSlot } from "../network-notice"
import { NetworkModeProvider } from "@/app/lib/network-mode/client"
import { leaveOpenWalletRequest, trackWalletRequest } from "@/app/lib/routers/wallet-steps"

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_AVANA_SANDBOX_MODE", "1")
  vi.stubEnv("NEXT_PUBLIC_AVANA_HOSTED_BUILD", "")
})
afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
})

describe("the warning for a request left in the wallet (checks 113, 114)", () => {
  it("shows after a network switch with a swap waiting in the wallet, and leaves when the wallet answers", async () => {
    render(
      <NetworkModeProvider mode="sandbox">
        <NetworkNoticeSlot />
      </NetworkModeProvider>,
    )
    expect(screen.queryByTestId("open-wallet-request-notice")).toBeNull()

    let answer!: (hash: string) => void
    const sent = trackWalletRequest(new Promise<string>((resolve) => (answer = resolve)))
    act(() => leaveOpenWalletRequest())
    expect(screen.getByRole("alert").textContent).toBe("A transaction is still waiting in your wallet. Confirm or reject it there.")

    await act(async () => {
      answer("0xhash")
      await sent
    })
    expect(screen.queryByTestId("open-wallet-request-notice")).toBeNull()
  })

  it("stays after a log out until it is dismissed", () => {
    render(
      <NetworkModeProvider mode="sandbox">
        <NetworkNoticeSlot />
      </NetworkModeProvider>,
    )
    void trackWalletRequest(new Promise<string>(() => undefined))
    act(() => leaveOpenWalletRequest({ forget: true }))
    const notice = screen.getByTestId("open-wallet-request-notice")
    act(() => notice.querySelector("button")!.click())
    expect(screen.queryByTestId("open-wallet-request-notice")).toBeNull()
  })
})
