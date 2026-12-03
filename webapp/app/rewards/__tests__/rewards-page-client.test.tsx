import { cleanup, render, screen, waitFor, within } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DisplayPreferencesProvider } from "@/app/components/display-preferences"
import { DEFAULT_REDEMPTION } from "@/convex/lib/redemptionRules"
import { SANDBOX_WALLET_ADDRESS } from "@/app/lib/sandbox-mode/identity"

/** The Rewards page in Sandbox, fed the shapes the Sandbox engine answers, and the signed-out chain page beside it. */

type Reads = Record<string, unknown>

const state = vi.hoisted(() => ({
  sandbox: true,
  params: new URLSearchParams(),
  reads: {} as Record<string, unknown>,
  history: [] as unknown[],
}))

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/rewards",
  useSearchParams: () => state.params,
}))
vi.mock("convex/react", () => ({
  useQuery: (ref: unknown, args: unknown) => (args === "skip" ? undefined : state.reads[getFunctionName(ref as never)]),
  usePaginatedQuery: () => ({ results: state.history, status: "Exhausted", loadMore: () => undefined }),
  useAction: () => vi.fn(async () => undefined),
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
}))
vi.mock("@/app/lib/convex/has-convex-client", () => ({ hasConvexClient: true }))
vi.mock("@/app/lib/i18n/use-translation", () => ({
  useTranslation: () => ({ t: (value: string) => value, language: "EN" }),
}))
vi.mock("@/app/lib/siwe/use-siwe-auth", () => ({ useSiweToken: () => null }))
vi.mock("@/app/lib/siwe/auth-store", () => ({ getSiweSession: () => null }))
vi.mock("@/app/lib/network-mode/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/network-mode/client")>()),
  useIsSandbox: () => state.sandbox,
  isSandboxPage: () => state.sandbox,
}))
vi.mock("@/app/lib/convex/siwe-convex-provider", () => ({
  getSiweConvexClient: () => ({ mutation: async () => ({ code: "abcd2345" }) }),
}))
vi.mock("@/app/lib/avana-session/avana-sessions-provider", () => ({
  useAvanaSessions: () => ({
    walletId: state.sandbox ? SANDBOX_WALLET_ADDRESS : "guest-1",
    borrow: { state: { markets: {} } },
    lend: { state: { markets: {} } },
  }),
}))

import { RewardsPageClient } from "@/app/rewards/rewards-page-client"

const DAY = 86_400_000
const NOW = Date.UTC(2026, 11, 2)
const INVITEES = [
  { wallet: "0x1111111111111111111111111111111111111111", joinedAt: NOW - 2 * DAY, activatedAt: null, action: null },
  {
    wallet: "0x2222222222222222222222222222222222222222",
    joinedAt: NOW - 6 * DAY,
    activatedAt: NOW - 6 * DAY + 9 * 3_600_000,
    action: { kind: "borrow", amountUsd: 1_500, at: NOW - 6 * DAY + 9 * 3_600_000 },
  },
]

const SANDBOX_READS: Reads = {
  "wallet/rewards:summary": {
    earnedPoints: 1287,
    completedQuests: ["connect-wallet", "first-lend-deposit", "supply-500-lend", "pledge-uniswap-v3-position"],
    historyChecked: true,
    availablePoints: 1287,
    redemption: DEFAULT_REDEMPTION,
    activeRedemptions: [],
  },
  "wallet/referrals:summary": { code: "abcd2345", invited: 2, active: 1, invitees: INVITEES },
  "wallet/referrals:leaderboard": {
    rows: [
      { rank: 1, owner: "0x3333333333333333333333333333333333333333", invited: 36, active: 24 },
      { rank: 2, owner: SANDBOX_WALLET_ADDRESS, invited: 2, active: 1 },
    ],
    me: { rank: 2, invited: 2, active: 1 },
  },
}

function renderPage(tab?: string) {
  state.params = new URLSearchParams(tab ? `tab=${tab}` : "")
  return render(
    <DisplayPreferencesProvider>
      <RewardsPageClient />
    </DisplayPreferencesProvider>,
  )
}

beforeEach(() => {
  state.sandbox = true
  state.reads = SANDBOX_READS
  state.history = [
    { kind: "fee", key: "fee:sandbox:sim-claim-1-lend-0", points: 41, at: NOW - 10 * DAY },
    { kind: "quest", key: "quest:first-lend-deposit", points: 40, at: NOW - 10 * DAY },
  ]
})
afterEach(cleanup)

describe("Rewards in Sandbox", () => {
  it("shows the Sandbox wallet's points with Redeem open once they pass one redemption step", () => {
    renderPage()
    expect(screen.getAllByText("1,287 pts").length).toBeGreaterThan(0)
    const claim = screen.getAllByText("Claim Rewards").map((node) => node.closest("a"))
    expect(claim.some((link) => link?.getAttribute("href")?.startsWith("/actions/rewards/claim"))).toBe(true)
    // Season 1 progress: the quests the wallet's history completed read Earned.
    expect(screen.getAllByText("Earned").length).toBeGreaterThanOrEqual(3)
  })

  it("has one Claim button, the Claimable card's, in brand style, and no sticky phone bar repeating it", () => {
    const { container } = renderPage()
    const claims = screen.getAllByText("Claim Rewards")
    expect(claims).toHaveLength(1)
    const link = claims[0]?.closest("a")
    expect(link?.getAttribute("href")).toMatch(/^\/actions\/rewards\/claim/)
    expect(link?.className).toMatch(/(^|\s)bg-brand(\s|$)/)
    expect(link?.className).toMatch(/(^|\s)text-brand-foreground(\s|$)/)
    expect(container.querySelector('[data-frame="mobile-bar"]')).toBeNull()
  })

  it("puts the points cards and Claim under the title, before the tabs, below lg; from lg the aside keeps the right column", () => {
    renderPage()
    const title = screen.getByRole("heading", { level: 1, name: "Rewards" })
    const claim = screen.getByText("Claim Rewards")
    const tabs = screen.getByRole("tablist", { name: "Rewards tabs" })
    // The DOM order is the one-column order: title, cards with Claim, tabs.
    expect(title.compareDocumentPosition(claim) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(claim.compareDocumentPosition(tabs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    const aside = claim.closest("aside")
    expect(aside?.className.split(/\s+/)).toEqual(expect.arrayContaining(["lg:col-start-2", "lg:row-span-2", "lg:row-start-1"]))
    expect(title.className.split(/\s+/)).toEqual(expect.arrayContaining(["lg:col-start-1", "lg:row-start-1", "lg:mb-6"]))
    expect(tabs.closest(".lg\\:row-start-2")?.className.split(/\s+/)).toContain("lg:col-start-1")
    expect(aside?.parentElement?.className.split(/\s+/)).toEqual(
      expect.arrayContaining(["grid", "gap-6", "lg:grid-cols-[minmax(0,1fr)_360px]", "lg:grid-rows-[auto_1fr]", "lg:gap-y-0"]),
    )
  })

  it("gives each quest card's description two lines", () => {
    const { container } = renderPage()
    const descriptions = [...container.querySelectorAll("[data-carousel-card] p")]
    expect(descriptions.length).toBeGreaterThan(0)
    for (const description of descriptions) {
      expect(description.className).toContain("line-clamp-2")
      expect(description.className).not.toContain("line-clamp-1")
    }
  })

  it("lists the points history and never asks for a wallet", () => {
    renderPage("history")
    expect(screen.queryByText(/Connect a wallet/)).toBeNull()
    expect(screen.getByText("Fees paid")).toBeInTheDocument()
    expect(screen.getByText("Quest")).toBeInTheDocument()
    expect(screen.getByText("+41")).toBeInTheDocument()
  })

  it("shows the Sandbox referral link, the invited friends and what they did", async () => {
    renderPage("referral")
    expect(screen.queryByText(/Connect a wallet/)).toBeNull()
    await waitFor(() => expect(screen.getByText(/\?ref=abcd2345$/)).toBeInTheDocument())
    const table = screen.getByRole("table", { name: "Invited" })
    const rows = within(table).getAllByRole("row").slice(1)
    expect(rows).toHaveLength(2)
    expect(rows[0]).toHaveTextContent("—")
    expect(rows[0]).toHaveTextContent("Invited")
    expect(rows[1]).toHaveTextContent("Borrow · $1.5K")
    expect(rows[1]).toHaveTextContent("Active")
  })

  it("ranks the Sandbox wallet on the leaderboard", () => {
    renderPage("leaderboard")
    expect(screen.getByText("#2", { selector: "span" })).toBeInTheDocument()
    expect(screen.getByText("(You)")).toBeInTheDocument()
  })
})

describe("Rewards on a chain without a sign-in", () => {
  it("still asks for a wallet for the history and the invite link", () => {
    state.sandbox = false
    state.reads = {}
    renderPage("history")
    expect(screen.getByText("Connect a wallet to see your points history.")).toBeInTheDocument()
    cleanup()
    renderPage("referral")
    expect(screen.getByText("Connect a wallet to get your invite link.")).toBeInTheDocument()
  })
})
