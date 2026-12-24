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

/** The Claimable card's Redeem AVA link (the pinned phone bar repeats it below md). */
function cardClaim(): HTMLAnchorElement | null {
  const text = screen.getAllByText("Redeem AVA").find((node) => !node.closest('[data-frame="mobile-bar"]'))
  return text?.closest("a") ?? null
}

describe("Rewards in Sandbox", () => {
  it("shows the Sandbox wallet's points with Redeem open once they pass one redemption step", () => {
    renderPage()
    expect(screen.getAllByText("1,287 AVA").length).toBeGreaterThan(0)
    const claim = screen.getAllByText("Redeem AVA").map((node) => node.closest("a"))
    expect(claim.some((link) => link?.getAttribute("href")?.startsWith("/actions/redeem"))).toBe(true)
    // Season 1 progress: the quests the wallet's history completed read Earned.
    expect(screen.getAllByText("Earned").length).toBeGreaterThanOrEqual(3)
  })

  // Speed audit, 24 Dec: the quests waited for the wallet's record, so the first picture (the page's largest paint)
  // started seconds late and the footer moved when they came.
  it("has the quest cards in place before the wallet's record arrives, the first picture first, no state claimed yet", () => {
    state.reads = { ...SANDBOX_READS, "wallet/rewards:summary": undefined }
    const { container } = renderPage()
    expect(screen.getByText("Make your first deposit")).toBeInTheDocument()
    const pictures = [...container.querySelectorAll<HTMLImageElement>("[data-carousel-card] img.h-24")]
    expect(pictures).toHaveLength(12)
    expect(pictures[0]).toHaveAttribute("fetchpriority", "high")
    expect(pictures.filter((picture) => picture.getAttribute("fetchpriority") === "high")).toHaveLength(1)
    for (const button of container.querySelectorAll("[data-carousel-card] button")) expect(button).toBeDisabled()
    expect(screen.queryByRole("button", { name: "Deposit" })).toBeNull()
  })

  it("shows no points-by-source line under the cards (Quests · Referral · Fees paid · Membership)", () => {
    state.reads = {
      ...SANDBOX_READS,
      "wallet/rewards:summary": {
        ...(SANDBOX_READS["wallet/rewards:summary"] as object),
        questPoints: 900,
        feePoints: 617,
        tenurePoints: 0,
      },
    }
    const { container } = renderPage()
    expect(screen.getAllByText("1,287 AVA").length).toBeGreaterThan(0)
    expect(container.textContent).not.toMatch(/Fees paid|Membership/)
  })

  // Josue, 23 Dec 2026: the "100 AVA: 0.2 bps off the Avana fee for 30 days" line under Redeem AVA is gone; the
  // Claimable card is its label, figure and button only.
  it("has no redeem note under the Redeemable AVA card, on any tab", () => {
    for (const tab of [undefined, "referral", "leaderboard"]) {
      const { container, unmount } = renderPage(tab)
      expect(container.textContent).not.toMatch(/bps off/i)
      expect(container.textContent).not.toMatch(/\d AVA: /)
      const card = screen.getByText("Redeemable AVA").parentElement!
      expect(card.querySelector("p")).toBeNull()
      unmount()
    }
  })

  // 23 Dec review: on a phone the card's button moves to the page's pinned bar (no buttons inside cards); from md the
  // Claimable card keeps it. One Redeem AVA shows at each width.
  it("has one Claim button per width: the Claimable card's from md, the pinned phone bar's below, both in brand style", () => {
    const { container } = renderPage()
    const claims = screen.getAllByText("Redeem AVA")
    expect(claims).toHaveLength(2)
    const bar = container.querySelector('[data-frame="mobile-bar"]')
    expect(bar?.closest(".md\\:hidden")).not.toBeNull()
    const card = cardClaim()
    expect(card?.closest(".max-md\\:hidden")).not.toBeNull()
    for (const link of [card, bar?.querySelector("a")]) {
      expect(link?.getAttribute("href")).toMatch(/^\/actions\/redeem/)
      expect(link?.className).toMatch(/(^|\s)bg-brand(\s|$)/)
      expect(link?.className).toMatch(/(^|\s)text-brand-foreground(\s|$)/)
    }
  })

  it("puts the points cards and Claim under the title, before the tabs, below lg; from lg the aside keeps the right column", () => {
    renderPage()
    const title = screen.getByRole("heading", { level: 1, name: "Rewards" })
    const claim = cardClaim()!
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

  // Two lines at most, never three (Josue, 22 Dec); the earned quest's faded hint stays as designed (23 Dec).
  it("keeps each quest card's description to two lines", () => {
    const { container } = renderPage()
    const descriptions = [...container.querySelectorAll("[data-carousel-card] p")]
    expect(descriptions.length).toBeGreaterThan(0)
    for (const description of descriptions) expect(description.className).toMatch(/line-clamp-2/)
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

  // F32 (Josue, 23 Dec): at 393px the wallet, date and action wrapped to two lines in 15px. On a phone every cell is one
  // line at 14px, with the short address and a short date; the Action cell gives way with an ellipsis. Desktop as before.
  it("keeps every invited friend's cell to one line on a phone: 14px, the short address and date, cut never wrapped", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(NOW)
    try {
      renderPage("referral")
      await waitFor(() => expect(screen.getByText(/\?ref=abcd2345$/)).toBeInTheDocument())
      const table = screen.getByRole("table", { name: "Invited" })
      expect(classesOf(table)).toEqual(expect.arrayContaining(["text-[15px]", "max-sm:text-[14px]"]))
      for (const header of within(table).getAllByRole("columnheader")) expect(classesOf(header)).toContain("max-sm:px-2")
      const rows = within(table).getAllByRole("row").slice(1)
      for (const row of rows) {
        const cells = within(row).getAllByRole("cell")
        expect(cells).toHaveLength(4)
        for (const cell of cells) expect(classesOf(cell)).toEqual(expect.arrayContaining(["whitespace-nowrap", "max-sm:px-2"]))
        // The address in the app's one short form, "0x2222…2222", never wrapped after its ellipsis.
        expect(cells[0]!.textContent).toMatch(/^0x[0-9a-fA-F]{4}…[0-9a-fA-F]{4}$/)
        // The date: "Nov 30" on a phone (the charts' day), "Nov 30, 2026" from sm.
        const [phoneDate, fullDate] = Array.from(cells[1]!.children)
        expect(classesOf(phoneDate)).toContain("sm:hidden")
        expect(phoneDate!.textContent).toMatch(/^[A-Z][a-z]{2} \d{1,2}$/)
        expect(classesOf(fullDate)).toContain("max-sm:hidden")
        expect(fullDate!.textContent).toMatch(/^[A-Z][a-z]{2} \d{1,2}, 2026$/)
        // The Action cell takes the room left and ends in an ellipsis on a narrow phone.
        expect(classesOf(cells[2])).toEqual(expect.arrayContaining(["max-sm:w-full", "max-sm:max-w-0", "max-sm:truncate"]))
      }
      // A friend who joined in an earlier year keeps the year, in digits.
      vi.setSystemTime(Date.UTC(2027, 5, 1))
      cleanup()
      renderPage("referral")
      await waitFor(() => expect(screen.getByRole("table", { name: "Invited" })).toBeInTheDocument())
      const phoneDate = within(screen.getByRole("table", { name: "Invited" })).getAllByRole("row")[1]!.querySelector(".sm\\:hidden")
      expect(phoneDate?.textContent).toMatch(/^\d{1,2}\/\d{1,2}\/26$/)
    } finally {
      vi.useRealTimers()
    }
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
    expect(rows[1]).toHaveTextContent("#1")
    expect(rows[1]).toHaveTextContent("325")
    expect(screen.queryByText(/No referrals yet/)).toBeNull()
  })

  // The board leaves the server with shortened addresses: the wallet still finds itself, once.
  it("marks the connected wallet's own row on a board of shortened addresses", () => {
    state.sandbox = false
    const rows = [
      { rank: 1, wallet: "0x0000…00a1", points: 325, quests: 2, invited: 1 },
      { rank: 2, wallet: "0xabcd…00B2", points: 150, quests: 1, invited: 0 },
    ]
    state.reads = { ...state.reads, "wallet/rewards:leaderboard": { rows, me: { rank: 2, points: 150, quests: 1, invited: 0 } } }
    render(<PointsLeaderboardPanel wallet="0xABCD0000000000000000000000000000000000b2" />)
    const shown = within(screen.getByTestId("points-leaderboard")).getAllByRole("row").slice(1)
    expect(shown.map((row) => [row.getAttribute("data-mine"), row.children[1]!.textContent])).toEqual([[null, "0x0000…00a1"], ["true", "0xabcd…00B2(You)"]])
  })
})

describe("Rewards on a chain without a sign-in", () => {
  it("still asks for a wallet for the invite link", () => {
    state.sandbox = false
    state.reads = {}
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
    const label = screen.getByText("Redeemable AVA")
    expect(classesOf(label)).toEqual(expect.arrayContaining(["text-[14px]", "text-muted-foreground"]))
    const card = label.parentElement
    const claim = cardClaim()
    expect(figure !== undefined && card?.contains(figure)).toBe(true)
    expect(card?.contains(claim)).toBe(true)
    expect(figure && claim ? figure.compareDocumentPosition(claim) & Node.DOCUMENT_POSITION_FOLLOWING : 0).toBeTruthy()
    expect(classesOf(claim)).toEqual(expect.arrayContaining(["bg-brand", "text-brand-foreground", "h-7", "text-[13px]"]))
  })

  it("shows the earned total under the balance as a stat: a 12px muted label over a 20px figure", () => {
    renderPage()
    const label = screen.getByText("Total earned")
    expect(classesOf(label)).toEqual(expect.arrayContaining(["text-[12px]", "text-muted-foreground"]))
    expect(classesOf(label.parentElement?.querySelector("span.truncate"))).toContain("text-[20px]")
    const balance = screen.getByText("Redeemable AVA")
    expect(balance.compareDocumentPosition(label) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it.each(["referral", "leaderboard"])("keeps the balance the only large figure on the %s tab", async (tab) => {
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
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Season 1", "Referral", "Leaderboard"])
    for (const tab of tabs) {
      const classes = classesOf(tab)
      expect(classes).toEqual(expect.arrayContaining(["text-[17px]", "md:text-[18px]", "font-normal"]))
      expect(classes).toContain(tab.getAttribute("aria-selected") === "true" ? "text-foreground" : "text-muted-foreground")
    }
  })

  it("sets the quest cards as list rows: 17px/18px normal titles, 13px text over 12px descriptions, a 13px prize, h-7 13px buttons", () => {
    const { container } = renderPage()
    expect(classesOf(screen.getByRole("heading", { level: 2, name: "Getting started" }))).toEqual(
      expect.arrayContaining(["text-[17px]", "md:text-[18px]", "font-normal"]),
    )
    const cards = [...container.querySelectorAll("[data-carousel-card]")]
    expect(cards.length).toBeGreaterThan(0)
    for (const card of cards) {
      expect(classesOf(card.querySelector("h3"))).toContain("text-[13px]")
      expect(classesOf(card.querySelector("p"))).toEqual(expect.arrayContaining(["text-[12px]"]))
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
        <PortfolioRewardsCards earnedAmount={1250} claimableAmount={300} claimHref="/actions/redeem" />
      </DisplayPreferencesProvider>,
    )
    const earned = screen.getByText("Total earned")
    const claimable = screen.getByText("Redeemable AVA")
    expect(earned.compareDocumentPosition(claimable) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    for (const label of [earned, claimable]) expect(classesOf(label)).toContain("text-[13px]")
    expect(largeFigures(container)).toHaveLength(0)
    expect(classesOf(screen.getByText("300 AVA"))).toContain("text-[20px]")
    const claim = screen.getByText("Redeem AVA").closest("a")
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
    expect(classesOf(card?.querySelector("p"))).toEqual(expect.arrayContaining(["text-[13px]"]))
    expect(classesOf(card?.querySelector(".font-data"))).toContain("text-[20px]")
    expect(classesOf(card?.querySelector("button"))).toEqual(expect.arrayContaining(["h-9", "[&_svg]:size-4"]))
  })
})
