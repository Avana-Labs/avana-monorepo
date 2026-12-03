import { act, cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fundTestnetWallet, resetTestnetFundingForTests } from "@/app/lib/onboarding/testnet-funding"
import { TestnetFundingNotice, TestnetFundingToast } from "@/app/components/onboarding/testnet-funding-toast"

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (s: string) => s }) }))
vi.mock("@/app/lib/borrow-system/chain-refs", () => ({ refreshBorrowAccountsAfterFunding: vi.fn() }))
vi.mock("@/app/lib/lend-system/use-chain-lend-positions", () => ({ requestLendPositionsRefresh: vi.fn() }))
vi.mock("@/app/lib/swap-system/use-convex-wallet-balances", () => ({ refreshWalletBalances: vi.fn() }))
vi.mock("@/app/lib/network-mode/client", () => ({ useNetworkMode: () => "ethereum-sepolia" }))
vi.mock("@/app/lib/siwe/use-siwe-auth", () => ({ useSiweToken: () => ({ wallet: WALLET }) }))
const route = vi.hoisted(() => ({ pathname: "/portfolio-2" }))
vi.mock("next/navigation", () => ({ usePathname: () => route.pathname }))

const WALLET = "0xabc0000000000000000000000000000000000001"

/** A grant whose faucet never answers, so it stays "sending". */
function startPendingGrant() {
  act(() => {
    void fundTestnetWallet(WALLET, vi.fn(() => new Promise<Response>(() => undefined)) as unknown as typeof fetch)
  })
}

beforeEach(() => {
  resetTestnetFundingForTests()
  localStorage.clear()
  route.pathname = "/portfolio-2"
})
afterEach(() => {
  cleanup()
})

// Josue (2 Dec 2026): the funding toast must never cover Portfolio 2's rail or page; it sits in the page's flow.
describe("testnet funding notice in the page's flow", () => {
  it("shows the grant's status in the page and hides the floating toast meanwhile", () => {
    render(
      <>
        <TestnetFundingToast />
        <TestnetFundingNotice className="mb-8" />
      </>,
    )
    startPendingGrant()
    const notice = screen.getByTestId("testnet-funding-notice")
    expect(notice).toHaveTextContent("Sending test funds to your wallet…")
    expect(notice.className).not.toMatch(/\bfixed\b/)
    expect(screen.queryByTestId("testnet-funding-toast")).toBeNull()
  })

  it("brings the floating toast back on a page without the notice", () => {
    const page = render(<TestnetFundingNotice />)
    render(<TestnetFundingToast />)
    startPendingGrant()
    expect(screen.queryByTestId("testnet-funding-toast")).toBeNull()
    page.unmount()
    expect(screen.getByTestId("testnet-funding-toast")).toHaveTextContent("Sending test funds to your wallet…")
  })

  it("shows nothing until a grant starts", () => {
    render(<TestnetFundingNotice />)
    expect(screen.queryByTestId("testnet-funding-notice")).toBeNull()
  })
})

// Josue (2 Dec 2026), P9: the onboarding page's own card shows the grant; the floating toast covered it on phones.
describe("testnet funding toast on the onboarding page", () => {
  it("stays hidden on /onboarding and shows again elsewhere", () => {
    route.pathname = "/onboarding"
    const onboarding = render(<TestnetFundingToast />)
    startPendingGrant()
    expect(screen.queryByTestId("testnet-funding-toast")).toBeNull()
    onboarding.unmount()

    route.pathname = "/dashboard"
    render(<TestnetFundingToast />)
    expect(screen.getByTestId("testnet-funding-toast")).toHaveTextContent("Sending test funds to your wallet…")
  })
})
