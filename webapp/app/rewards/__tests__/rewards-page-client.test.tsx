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
import { PortfolioRewardsCards } from "@/app/dashboard/_rewards-components/rewards-balance-hero"
import { RewardsQuestSection } from "@/app/dashboard/_rewards-components/quests-tab"
import { questsByTab } from "@/app/lib/data/rewards/quests"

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

/** An element's classes (getAttribute also reads an SVG's). */
function classesOf(element: Element | null | undefined): string[] {
  return (element?.getAttribute("class") ?? "").split(/\s+/).filter(Boolean)
}

/** Every element set in type over 20px, other than the page title: the page's large figures. */
function largeFigures(container: HTMLElement): Element[] {
  return [...container.querySelectorAll("*")].filter(
    (node) =>
      node.tagName !== "H1" &&
      classesOf(node).some((name) => {
        const px = /^(?:[a-z]+:)?text-\[(\d+)px\]$/.exec(name)?.[1]
        return px !== undefined && Number(px) > 20
      }),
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
    // A quest row names its quest, not just "Quest".
    expect(screen.getByText("Make your first deposit")).toBeInTheDocument()
    expect(screen.queryByText("Quest")).toBeNull()
    expect(screen.getByText("+41 AVA")).toBeInTheDocument()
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

  // S7-70: /rewards?tab=referral showed the Leaderboard. The address names the tab, whatever was tapped before.
  it("opens the tab its address names, and a tap shows its tab until the address moves", () => {
    const selected = () => screen.getByRole("tab", { selected: true }).textContent
    const page = renderPage("referral")
    expect(selected()).toBe("Referral")
    fireEvent.click(screen.getByRole("tab", { name: "Leaderboard" }))
    expect(selected()).toBe("Leaderboard")
    // A link to another tab while the tapped one shows: the address wins.
    state.params = new URLSearchParams("tab=history")
    page.rerender(
      <DisplayPreferencesProvider>
        <RewardsPageClient />
      </DisplayPreferencesProvider>,
    )
    expect(selected()).toBe("History")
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
    expect(rows[1]).toHaveTextContent("#1")
    expect(rows[1]).toHaveTextContent("325")
    expect(screen.queryByText(/No referrals yet/)).toBeNull()
  })
})

describe("Rewards on a chain without a sign-in", () => {
  it("still asks for a wallet for the history and the invite link", () => {
    state.sandbox = false
    state.reads = {}
    renderPage("history")
    expect(screen.getByText("Connect a wallet to see your AVA history.")).toBeInTheDocument()
    cleanup()
    renderPage("referral")
    expect(screen.getByText("Connect a wallet to get your invite link.")).toBeInTheDocument()
  })
})

// U2: the page takes Portfolio 2's type scale (P28) from @/app/lib/ui/type-scale, with one large figure only.
describe("Rewards on Portfolio 2's type scale", () => {
  it("makes the claimable points the one large figure, under a 14px muted label, with the brand Claim under them", () => {
    const { container } = renderPage()
    const [figure, ...others] = largeFigures(container)
    expect(others).toHaveLength(0)
    expect(classesOf(figure)).toEqual(expect.arrayContaining(["text-[26px]", "md:text-[30px]", "font-normal"]))
    expect(figure).toHaveTextContent("1,287 AVA")
    const label = screen.getByText("Claimable Rewards")
    expect(classesOf(label)).toEqual(expect.arrayContaining(["text-[14px]", "text-muted-foreground"]))
    const card = label.parentElement
    const claim = screen.getByText("Claim Rewards").closest("a")
    expect(figure !== undefined && card?.contains(figure)).toBe(true)
    expect(card?.contains(claim)).toBe(true)
    expect(figure && claim ? figure.compareDocumentPosition(claim) & Node.DOCUMENT_POSITION_FOLLOWING : 0).toBeTruthy()
    expect(classesOf(claim)).toEqual(expect.arrayContaining(["bg-brand", "text-brand-foreground", "h-7", "text-[13px]"]))
  })

  it("shows the earned total under the balance as a stat: a 12px muted label over a 20px figure", () => {
    renderPage()
    const label = screen.getByText("Total Rewards Earned")
    expect(classesOf(label)).toEqual(expect.arrayContaining(["text-[12px]", "text-muted-foreground"]))
    expect(classesOf(label.parentElement?.querySelector("span.truncate"))).toContain("text-[20px]")
    const balance = screen.getByText("Claimable Rewards")
    expect(balance.compareDocumentPosition(label) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it.each(["referral", "leaderboard", "history"])("keeps the balance the only large figure on the %s tab", async (tab) => {
    const { container } = renderPage(tab)
    if (tab === "referral") await waitFor(() => expect(screen.getByText(/\?ref=abcd2345$/)).toBeInTheDocument())
    const figures = largeFigures(container)
    expect(figures).toHaveLength(1)
    expect(figures[0]).toHaveTextContent("1,287 AVA")
  })

  // UX4, C22: tabs and section titles at 17px/18px normal, a notch over the 15/16px body text.
  it("draws the tabs at 17px/18px normal, muted until chosen", () => {
    renderPage()
    const tabs = within(screen.getByRole("tablist", { name: "Rewards tabs" })).getAllByRole("tab")
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Season 1", "Referral", "Leaderboard", "History"])
    for (const tab of tabs) {
      const classes = classesOf(tab)
      expect(classes).toEqual(expect.arrayContaining(["text-[17px]", "md:text-[18px]", "font-normal"]))
      expect(classes).toContain(tab.getAttribute("aria-selected") === "true" ? "text-foreground" : "text-muted-foreground")
    }
  })

  it("sets the quest cards as list rows: 17px/18px normal titles, 13px text over 12px descriptions, a 13px prize, h-7 13px buttons", () => {
    const { container } = renderPage()
    expect(classesOf(screen.getByRole("heading", { level: 2, name: "Getting Started" }))).toEqual(
      expect.arrayContaining(["text-[17px]", "md:text-[18px]", "font-normal"]),
    )
    const cards = [...container.querySelectorAll("[data-carousel-card]")]
    expect(cards.length).toBeGreaterThan(0)
    for (const card of cards) {
      expect(classesOf(card.querySelector("h3"))).toContain("text-[13px]")
      expect(classesOf(card.querySelector("p"))).toEqual(expect.arrayContaining(["text-[12px]", "line-clamp-2"]))
      expect(classesOf(card.querySelector(".font-data"))).toContain("text-[13px]")
      expect(classesOf(card.querySelector("button"))).toEqual(expect.arrayContaining(["h-7", "text-[13px]"]))
    }
  })

  // DS1: every table at the Loop table's size (66px rows, 15px text); the rank card stays 13px.
  it("lists the leaderboard in 66px rows of 15px text, the wallet's own row in brand", () => {
    renderPage("leaderboard")
    expect(classesOf(screen.getByText("#2", { selector: "span" }).closest("div"))).toEqual(
      expect.arrayContaining(["min-h-12", "text-[13px]"]),
    )
    const table = screen.getByRole("table")
    expect(classesOf(table)).toContain("text-[15px]")
    const rows = within(table).getAllByRole("row").slice(1)
    expect(rows).toHaveLength(2)
    for (const row of rows) expect(classesOf(row)).toContain("h-[66px]")
    expect(classesOf(rows[1])).toContain("text-brand")
  })

  it("lists the history in 66px rows of 15px text, with an h-7 13px Load more that is not brand", () => {
    state.historyStatus = "CanLoadMore"
    renderPage("history")
    const table = screen.getByRole("table")
    expect(classesOf(table)).toContain("text-[15px]")
    expect(classesOf(within(table).getAllByRole("row")[0])).toContain("h-[34px]")
    for (const row of within(table).getAllByRole("row").slice(1)) expect(classesOf(row)).toContain("h-[66px]")
    const more = classesOf(screen.getByRole("button", { name: "Load more" }))
    expect(more).toEqual(expect.arrayContaining(["h-7", "text-[13px]"]))
    expect(more).not.toContain("bg-brand")
  })

  it("sets the referral panel on the scale: a 17px/18px title, 12px labels over 20px counts, an h-7 13px Copy link, 66px rows", async () => {
    renderPage("referral")
    await waitFor(() => expect(screen.getByText(/\?ref=abcd2345$/)).toBeInTheDocument())
    expect(classesOf(screen.getByRole("heading", { level: 2, name: "Invite friends" }))).toEqual(
      expect.arrayContaining(["text-[17px]", "md:text-[18px]", "font-normal"]),
    )
    const copy = classesOf(screen.getByRole("button", { name: "Copy link" }))
    expect(copy).toEqual(expect.arrayContaining(["h-7", "text-[13px]"]))
    expect(copy).not.toContain("bg-brand")
    const invited = screen.getByText("Invited", { selector: "dt" })
    expect(classesOf(invited)).toEqual(expect.arrayContaining(["text-[12px]", "text-muted-foreground"]))
    expect(classesOf(invited.nextElementSibling)).toContain("text-[20px]")
    const table = screen.getByRole("table", { name: "Invited" })
    expect(classesOf(table)).toContain("text-[15px]")
    for (const row of within(table).getAllByRole("row").slice(1)) expect(classesOf(row)).toContain("h-[66px]")
  })
})

// The current Portfolio (/dashboard) shares these components: without a variant they keep their own look.
describe("The rewards components' default look", () => {
  it("keeps the cards: earned first, 13px labels, 20px figures, a 12px Claim beside the claimable figure", () => {
    const { container } = render(
      <DisplayPreferencesProvider>
        <PortfolioRewardsCards earnedAmount={1250} claimableAmount={300} claimHref="/actions/rewards/claim" />
      </DisplayPreferencesProvider>,
    )
    const earned = screen.getByText("Total Rewards Earned")
    const claimable = screen.getByText("Claimable Rewards")
    expect(earned.compareDocumentPosition(claimable) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    for (const label of [earned, claimable]) expect(classesOf(label)).toContain("text-[13px]")
    expect(largeFigures(container)).toHaveLength(0)
    expect(classesOf(screen.getByText("300 AVA"))).toContain("text-[20px]")
    const claim = screen.getByText("Claim Rewards").closest("a")
    expect(classesOf(claim)).toContain("text-[12px]")
    expect(claim?.parentElement).toBe(screen.getByText("300 AVA").parentElement?.parentElement)
  })

  it("keeps the quest cards: a 16px/18px section title, 13px descriptions, a 20px prize and h-9 buttons", () => {
    const quests = questsByTab({ earned: "Earned" }, new Set())["getting-started"] ?? []
    const { container } = render(
      <RewardsQuestSection title="Getting Started" quests={quests} onTaskAction={async () => undefined} />,
    )
    expect(classesOf(screen.getByRole("heading", { level: 2, name: "Getting Started" }))).toEqual(
      expect.arrayContaining(["text-[16px]", "md:text-[18px]", "font-normal"]),
    )
    const card = container.querySelector("[data-carousel-card]")
    expect(classesOf(card?.querySelector("p"))).toEqual(expect.arrayContaining(["text-[13px]", "line-clamp-2"]))
    expect(classesOf(card?.querySelector(".font-data"))).toContain("text-[20px]")
    expect(classesOf(card?.querySelector("button"))).toEqual(expect.arrayContaining(["h-9", "[&_svg]:size-4"]))
  })
})
