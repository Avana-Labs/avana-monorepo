import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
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
  historyStatus: "Exhausted",
}))

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/rewards",
  useSearchParams: () => state.params,
}))
vi.mock("convex/react", () => ({
  useQuery: (ref: unknown, args: unknown) => (args === "skip" ? undefined : state.reads[getFunctionName(ref as never)]),
  usePaginatedQuery: () => ({ results: state.history, status: state.historyStatus, loadMore: () => undefined }),
  useAction: () => vi.fn(async () => undefined),
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
}))
// The boards' rows come from the CDN and the wallet's own place from one Convex read (rewards-page-client `useBoard`).
vi.mock("@/app/lib/convex/use-fast-query", () => ({
  useFastQuery: (ref: unknown, args: unknown) => (args === "skip" ? undefined : state.reads[getFunctionName(ref as never)]),
}))
vi.mock("@/app/lib/convex/use-once-query", () => ({
  useOnceQuery: (ref: unknown, args: unknown) => (args === "skip" ? undefined : state.reads[getFunctionName(ref as never)]),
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

import { PointsLeaderboardPanel, RewardsPageClient } from "@/app/rewards/rewards-page-client"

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
  state.historyStatus = "Exhausted"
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
    expect(screen.getAllByText("1,287 AVA").length).toBeGreaterThan(0)
    const claim = screen.getAllByText("Redeem AVA").map((node) => node.closest("a"))
    expect(claim.some((link) => link?.getAttribute("href")?.startsWith("/rewards/redeem"))).toBe(true)
    // Season 1 progress: the quests the wallet's history completed read Earned.
    expect(screen.getAllByText("Earned").length).toBeGreaterThanOrEqual(3)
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
    expect(rows[1]).toHaveTextContent("Borrow · $1.50K")
    expect(rows[1]).toHaveTextContent("Active")
  })

  // /rewards?tab=referral showed the Leaderboard. The address names the tab, whatever was tapped before.
  it("opens the tab its address names, and a tap shows its tab until the address moves", () => {
    const selected = () => screen.getByRole("tab", { selected: true }).textContent
    const page = renderPage("referral")
    expect(selected()).toBe("Referral")
    fireEvent.click(screen.getByRole("tab", { name: "Leaderboard" }))
    expect(selected()).toBe("Leaderboard")
    // A link to another tab while the tapped one shows: the address wins.
    state.params = new URLSearchParams("tab=rewards")
    page.rerender(
      <DisplayPreferencesProvider>
        <RewardsPageClient />
      </DisplayPreferencesProvider>,
    )
    expect(selected()).toBe("Season 1")
    state.params = new URLSearchParams("tab=referral")
    page.rerender(
      <DisplayPreferencesProvider>
        <RewardsPageClient />
      </DisplayPreferencesProvider>,
    )
    expect(selected()).toBe("Referral")
  })
})

describe("Rewards leaderboard on a chain", () => {
  const OTHER = "0x00000000000000000000000000000000000000a1"
  const board = (me: object | null) => ({
    "wallet/rewards:leaderboard": { rows: [{ rank: 1, wallet: OTHER, points: 325, quests: 2, invited: 1 }], me },
  })

  it("ranks every wallet by points and pins the connected wallet's own row on top, never an empty board", () => {
    state.sandbox = false
    state.reads = { ...state.reads, ...board({ rank: 2, points: 0, quests: 0, invited: 0 }) }
    render(<PointsLeaderboardPanel wallet="0x00000000000000000000000000000000000000B2" />)
    const rows = within(screen.getByTestId("points-leaderboard")).getAllByRole("row").slice(1)
    expect(rows).toHaveLength(2)
    expect(rows[0]).toHaveAttribute("data-mine", "true")
    expect(rows[0]).toHaveTextContent("#2")
    expect(rows[0]).toHaveTextContent("(You)")
    // The address and "(You)" read as two words, copied or read aloud.
    expect((rows[0] as HTMLTableRowElement).cells[1]!.textContent).toMatch(/[0-9a-f] \(You\)$/i)
    expect(rows[1]).toHaveTextContent("#1")
    expect(rows[1]).toHaveTextContent("325")
    expect(screen.queryByText(/No referrals yet/)).toBeNull()
  })
})
