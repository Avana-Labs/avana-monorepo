import { act, cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fundTestnetWallet, resetTestnetFundingForTests } from "@/app/lib/onboarding/testnet-funding"
import { TestnetFundingNotice } from "@/app/components/onboarding/testnet-funding-toast"
import { NetworkNoticeSlot, PageNoticeStrip, usePageNotice } from "@/app/components/network-mode/network-notice"
import { CriticalMomentBanner } from "@/app/components/site-chrome/critical-moment-banner"

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (s: string) => s }) }))
vi.mock("@/app/lib/borrow-system/chain-refs", () => ({ refreshBorrowAccountsAfterFunding: vi.fn() }))
vi.mock("@/app/lib/lend-system/use-chain-lend-positions", () => ({ requestLendPositionsRefresh: vi.fn() }))
vi.mock("@/app/lib/swap-system/use-convex-wallet-balances", () => ({ refreshWalletBalances: vi.fn() }))
vi.mock("@/app/lib/network-mode/client", () => ({ useNetworkMode: () => "ethereum-sepolia", useNetworkSwitch: () => null }))
vi.mock("@/app/lib/network-mode/try-testnet", () => ({ tryTestnetName: () => "Sepolia", useConnectAfterSwitch: () => undefined, useTryRealTestnet: () => null }))
vi.mock("@/app/lib/siwe/use-siwe-auth", () => ({ useSiweToken: () => ({ wallet: WALLET }) }))
const route = vi.hoisted(() => ({ pathname: "/portfolio" }))
vi.mock("next/navigation", () => ({ usePathname: () => route.pathname }))
const digest = vi.hoisted(() => ({ critical: null as null | Record<string, unknown> }))
vi.mock("@/app/components/site-chrome/use-notification-digest", () => ({
  useNotificationDigest: () => ({ digest: { critical: digest.critical, needs: [], name: null } }),
}))
vi.mock("@/app/components/site-chrome/notifications-panel", () => ({ useDigestFormatters: () => ({}) }))
vi.mock("@/app/components/site-chrome/notification-digest", () => ({
  criticalLine: () => "Your ETH / USDT position is at 1.09 health.",
  itemCopy: () => ({ button: "Deleverage", body: "" }),
}))

const WALLET = "0xabc0000000000000000000000000000000000001"

/** A grant whose faucet never answers, so it stays "sending". */
function startPendingGrant() {
  act(() => {
    void fundTestnetWallet(WALLET, vi.fn(() => new Promise<Response>(() => undefined)) as unknown as typeof fetch)
  })
}

function SetupNote({ text }: { text: string }) {
  usePageNotice({ text, link: { href: "/onboarding", label: "Enter the testnet" } })
  return null
}

function slot() {
  return (
    <NetworkNoticeSlot
      urgent={
        <>
          <CriticalMomentBanner />
          <TestnetFundingNotice />
          <PageNoticeStrip />
        </>
      }
    />
  )
}

beforeEach(() => {
  resetTestnetFundingForTests()
  localStorage.clear()
  sessionStorage.clear()
  route.pathname = "/portfolio"
  digest.critical = null
})
afterEach(() => {
  cleanup()
})

// Every banner shows in the one notice place under the header, one at a time, the most urgent first.
describe("notices in the notice place", () => {
  it("shows the test-funds status there, in place of the network notice, and never floating", () => {
    render(slot())
    expect(screen.getByTestId("network-notice").parentElement).not.toHaveClass("hidden")
    startPendingGrant()
    const notice = screen.getByTestId("testnet-funding-notice")
    expect(notice).toHaveTextContent("Sending test funds to your wallet…")
    expect(screen.getByTestId("network-notice-slot")).toContainElement(notice)
    expect(notice.outerHTML).not.toMatch(/\bfixed\b/)
    // No close button while the funds are on their way.
    expect(screen.getByTestId("network-notice").parentElement).toHaveClass("hidden")
    expect(notice.querySelector('button[aria-label="Dismiss"]')).toBeNull()
  })

  it("shows a page's own notice there, and takes it away with the page", () => {
    const page = render(<SetupNote text="Finish setting up your wallet to start transacting." />)
    render(slot())
    expect(screen.getByTestId("page-notice")).toHaveTextContent("Finish setting up your wallet to start transacting.")
    expect(screen.getByRole("link", { name: /Enter the testnet/ })).toHaveAttribute("href", "/onboarding")
    page.unmount()
    expect(screen.queryByTestId("page-notice")).toBeNull()
    expect(screen.getByTestId("network-notice").parentElement).not.toHaveClass("hidden")
  })

  it("shows one notice at a time: a position close to liquidation before test funds before the page's own", () => {
    digest.critical = { id: "eth-usdt", healthFactor: 1.09, href: "/portfolio?tab=loop" }
    render(<SetupNote text="Finish setting up your wallet to start transacting." />)
    render(slot())
    startPendingGrant()
    expect(screen.getByTestId("critical-moment-banner")).toHaveTextContent("1.09 health")
    expect(screen.queryByTestId("testnet-funding-notice")).toBeNull()
    expect(screen.queryByTestId("page-notice")).toBeNull()
    expect(screen.getByTestId("network-notice").parentElement).toHaveClass("hidden")
  })

  it("stays hidden on the onboarding page, whose own card shows the grant", () => {
    route.pathname = "/onboarding"
    render(slot())
    startPendingGrant()
    expect(screen.queryByTestId("testnet-funding-notice")).toBeNull()
  })
})
