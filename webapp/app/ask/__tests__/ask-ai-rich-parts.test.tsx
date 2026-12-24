import { cleanup, render, screen, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// Rich parts now come from the separate `messageParts` query, not embedded in
// the streamed messages. partsMock feeds that query (and harmlessly also the
// quota query, which these tests don't assert on).
const partsMock = vi.fn<() => Array<{ messageId: string; parts: unknown }>>(() => [])
vi.mock("../components/ask-ai-side-panel", () => ({ AskAISidePanel: () => null, AskAIPositionChip: () => null, AskAISettingsMenu: () => null, ASK_AI_COMPOSE_EVENT: "ask-ai:compose", ASK_AI_OPEN_SETTINGS_EVENT: "ask-ai:open-settings" }))
vi.mock("convex/react", () => ({
  useAction: () => async () => ({ text: "Done" }),
  useQuery: () => partsMock(),
  // An active thread so the rich-parts subscriber mounts (its query is gated on a
  // resolved thread, matching production).
  usePaginatedQuery: () => ({
    results: [{ threadId: "thread-test", title: "T", status: "active", updatedAt: 1 }],
    status: "Exhausted",
    loadMore: vi.fn(),
  }),
  useMutation: () => async () => ({ threadId: "thread-test", title: "New Chat" }),
}))

const messagesMock = vi.fn()
vi.mock("@convex-dev/agent/react", () => ({
  useUIMessages: () => messagesMock(),
}))

import { AskAIPageClient } from "../ask-ai-page-client"
import { preloadAskAIAnswerParts } from "../components/ask-ai-lazy"

// Fetched ahead in the app; the tests draw the loaded parts.
await preloadAskAIAnswerParts()

// The chat this tab had open: /ask itself lands on a new chat (23 Dec deep dive), so these tests reopen it.
beforeEach(() => window.sessionStorage.setItem("avana.ask-ai.active-thread", "thread-test"))
afterEach(() => {
  cleanup()
  window.sessionStorage.clear()
  messagesMock.mockReset()
  partsMock.mockReset()
  partsMock.mockReturnValue([])
})

describe("AskAIPageClient rich parts", () => {
  it("renders a financial result card and retrieval chunks from persisted richParts", () => {
    messagesMock.mockReturnValue({
      status: "Exhausted",
      loadMore: vi.fn(),
      results: [
        { id: "u1", role: "user", text: "How much can I borrow?", _creationTime: 1, status: "success" },
        {
          id: "a1",
          role: "assistant",
          text: "Here is your borrow capacity.",
          _creationTime: 2,
          status: "success",
        },
      ],
    })
    partsMock.mockReturnValue([
      {
        messageId: "a1",
        parts: {
          retrievalChunks: [
            { title: "Borrow docs", locator: "§2.1", text: "Collateral factors explained.", score: 0.91 },
          ],
          financialResults: [
            {
              kind: "borrow_capacity",
              dataProvenance: "connected_wallet",
              payload: {
                kind: "borrow_capacity",
                title: "Borrow capacity",
                freshness: "fresh",
                metrics: [{ label: "Available", value: "$1,200" }],
              },
            },
          ],
        },
      },
    ])

    render(<AskAIPageClient />)

    expect(screen.getByRole("region", { name: "Borrow capacity" })).toBeInTheDocument()
    expect(screen.getByText("$1,200")).toBeInTheDocument()
    expect(screen.getByText("Borrow docs")).toBeInTheDocument()
    // MarkdownText renders the answer as one node, so match the sentence.
    expect(screen.getByText(/Here is your borrow capacity/)).toBeInTheDocument()

    const timestamps = Array.from(document.querySelectorAll("time"))
    expect(timestamps).toHaveLength(2)
    for (const timestamp of timestamps) {
      expect(timestamp).toHaveClass("px-2", "py-1.5")
      expect(timestamp).not.toHaveClass("pr-2", "mt-1.5")
    }
  })

  const portfolioPayload = {
    walletRequired: false,
    dataProvenance: "connected_wallet",
    totals: {
      lendNetValueUsd: 300152.89,
      borrowNetValueUsd: 346584.5,
      liquidNetValueUsd: 106950.48,
      netValueUsd: 753687.87,
    },
    asOf: 0,
  }
  const renderPortfolioAnswer = (question: string) => {
    messagesMock.mockReturnValue({
      status: "Exhausted",
      loadMore: vi.fn(),
      results: [
        { id: "u1", role: "user", text: question, _creationTime: 1, status: "success" },
        { id: "a1", role: "assistant", text: "Your net value is $753,687.87.", _creationTime: 2, status: "success" },
      ],
    })
    partsMock.mockReturnValue([
      {
        messageId: "a1",
        parts: {
          financialResults: [{ kind: "portfolio", dataProvenance: "connected_wallet", payload: portfolioPayload }],
        },
      },
    ])
    render(<AskAIPageClient />)
  }

  it("answers a plain portfolio question in text only, with no portfolio card", () => {
    renderPortfolioAnswer(
      "What is my exact net value and the three canonical component values? Show the numbers that reconcile to the total.",
    )
    expect(screen.getByText("Your net value is $753,687.87.")).toBeInTheDocument()
    expect(screen.queryByRole("region", { name: "Your Avana portfolio" })).toBeNull()
  })

  it("shows a compact product table when asked to see the portfolio", () => {
    renderPortfolioAnswer("Show me my portfolio")
    expect(screen.getByRole("region", { name: "Your Avana portfolio" })).toBeInTheDocument()
    expect(screen.getAllByRole("columnheader").map((header) => header.textContent)).toEqual(["Product", "Value"])
    expect(screen.getByText("$300,152.89")).toBeInTheDocument()
  })

  // 17 Dec Sepolia run: "Analyze my positions" answered in plain text; the wallet's own positions are a card now.
  it("lists the wallet's positions with their token icons for the Positions chip", () => {
    messagesMock.mockReturnValue({
      status: "Exhausted",
      loadMore: vi.fn(),
      results: [
        { id: "u1", role: "user", text: "Analyze my positions", _creationTime: 1, status: "success" },
        { id: "a1", role: "assistant", text: "One pledge, health factor 27.01.", _creationTime: 2, status: "success" },
      ],
    })
    partsMock.mockReturnValue([
      {
        messageId: "a1",
        parts: {
          financialResults: [
            {
              kind: "portfolio",
              dataProvenance: "connected_wallet",
              payload: {
                totals: { netValueUsd: 1650.02, totalDebtUsd: 49.98 },
                lowestHealthFactor: 27.01,
                lend: [{ symbol: "GHO", valueUsd: 3, state: "supplied" }],
                borrow: [
                  { symbol: "USDC / USDT", valueUsd: 1500, state: "collateral", venue: "Uniswap v3" },
                  { symbol: "GHO", valueUsd: 49.98, state: "debt" },
                ],
                umbrella: [{ symbol: "GHO", valueUsd: 100, state: "staked" }],
                liquid: [],
                loops: [],
              },
            },
          ],
        },
      },
    ])
    render(<AskAIPageClient />)
    const card = screen.getByRole("region", { name: "Your Avana portfolio" })
    expect(within(card).getAllByRole("columnheader").map((header) => header.textContent)).toEqual(["Position", "Type", "Value"])
    expect(within(card).getByText("Collateral · Uniswap v3")).toBeInTheDocument()
    expect(within(card).getByText("$1,500.00")).toBeInTheDocument()
    expect(within(card).getByText("-$49.98")).toBeInTheDocument()
    expect(within(card).getByText("Umbrella")).toBeInTheDocument()
    expect(within(card).getByText("27.01")).toBeInTheDocument()
    // Every row leads with its token icon(s).
    expect(card.querySelectorAll("tbody tr").length).toBe(4)
    for (const row of card.querySelectorAll("tbody tr")) expect(row.querySelector("img, svg, [data-token-icon]")).not.toBeNull()
  })

  it("renders a compact price chart without a redundant one-row market table", () => {
    messagesMock.mockReturnValue({
      status: "Exhausted",
      loadMore: vi.fn(),
      results: [
        { id: "u1", role: "user", text: "ETH price", _creationTime: 1, status: "success" },
        { id: "a1", role: "assistant", text: "ETH is $4,321.", _creationTime: 2, status: "success" },
      ],
    })
    partsMock.mockReturnValue([
      {
        messageId: "a1",
        parts: {
          financialResults: [
            {
              kind: "market",
              payload: {
                providerData: [
                  {
                    source: "defillama",
                    kind: "token_price",
                    key: "weth",
                    data: { symbol: "weth", priceUsd: 4321 },
                    freshness: "fresh",
                  },
                ],
              },
            },
          ],
          visual: { label: "WETH price", value: "$4,321.123456", delta: "+2.10%", points: [4200, 4250, 4321] },
        },
      },
    ])

    render(<AskAIPageClient />)
    expect(screen.queryByRole("columnheader", { name: "Market" })).not.toBeInTheDocument()
    expect(screen.queryByText("defillama")).not.toBeInTheDocument()
    const chart = screen.getByRole("img", { name: "WETH price: $4,321.12" })
    expect(chart).toBeInTheDocument()
    expect(chart.querySelector("path")).not.toBeInTheDocument()
    expect(screen.getByText("ETH is $4,321.")).toBeInTheDocument()
  })

  it("renders lending markets (APY + TVL) and drops the redundant lone price row", () => {
    messagesMock.mockReturnValue({
      status: "Exhausted",
      loadMore: vi.fn(),
      results: [
        { id: "u1", role: "user", text: "aave supply apy on lending markets", _creationTime: 1, status: "success" },
        { id: "a1", role: "assistant", text: "AAVE supply APY is 7.56%.", _creationTime: 2, status: "success" },
      ],
    })
    partsMock.mockReturnValue([
      {
        messageId: "a1",
        parts: {
          financialResults: [
            {
              kind: "market",
              payload: {
                // Lending data lives in `markets`; the only `providerData` hit is a
                // bare token price, which must not become the whole table.
                markets: [{ symbol: "AAVE", supplyApyPct: 7.56, tvlUsd: 101_011_986, venueLabel: "Aave" }],
                providerData: [
                  { source: "defillama", kind: "token_price", key: "aave", data: { symbol: "aave", priceUsd: 123.38 } },
                ],
              },
            },
          ],
        },
      },
    ])

    render(<AskAIPageClient />)
    expect(screen.getByRole("columnheader", { name: "Market" })).toBeInTheDocument()
    expect(screen.getByText("7.56% APY")).toBeInTheDocument()
    expect(screen.getByText("$101.01M")).toBeInTheDocument()
    // The lone token-price row is dropped once a richer market row exists.
    expect(screen.queryByText("$123.38")).not.toBeInTheDocument()
  })

  it("names the figures an answer gave that its data does not account for, and stays silent when there are none", () => {
    const answer = (parts: unknown) => {
      cleanup()
      messagesMock.mockReturnValue({
        status: "Exhausted",
        loadMore: vi.fn(),
        results: [
          { id: "u1", role: "user", text: "What is my net value?", _creationTime: 1, status: "success" },
          { id: "a1", role: "assistant", text: "Your net value is $224,100.", _creationTime: 2, status: "success" },
        ],
      })
      partsMock.mockReturnValue([{ messageId: "a1", parts }])
      render(<AskAIPageClient />)
      return screen.queryByTestId("ask-ai-unverified")
    }
    expect(answer({ unverifiedFigures: ["$224,100", "9.2%"] })).toHaveTextContent("Not found in your data, check before relying on it: $224,100, 9.2%")
    expect(answer({ sources: [] })).toBeNull()
  })

  it("does not fabricate a card when the payload is not display-ready", () => {
    messagesMock.mockReturnValue({
      status: "Exhausted",
      loadMore: vi.fn(),
      results: [
        {
          id: "a1",
          role: "assistant",
          text: "Answer.",
          _creationTime: 2,
          status: "success",
        },
      ],
    })
    partsMock.mockReturnValue([
      { messageId: "a1", parts: { financialResults: [{ kind: "portfolio", payload: { raw: 123 } }] } },
    ])

    render(<AskAIPageClient />)
    expect(screen.queryByRole("region")).not.toBeInTheDocument()
  })

  it("shows a friendly error with no feedback or retry controls for a persisted failed turn", () => {
    messagesMock.mockReturnValue({
      status: "Exhausted",
      loadMore: vi.fn(),
      results: [
        { id: "u1", role: "user", text: "Break it", _creationTime: 1, status: "success" },
        { id: "a1", role: "assistant", text: "", _creationTime: 2, status: "failed" },
      ],
    })

    render(<AskAIPageClient />)

    expect(screen.getByRole("alert")).toBeInTheDocument()
    expect(screen.getByText(/something went wrong/i)).toBeInTheDocument()
    expect(screen.queryByText(/thinking/i)).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Copy answer" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Mark answer as helpful" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument()
  })

  it("keeps thinking visible while a streaming assistant message has no renderable answer", () => {
    // Asked just now: the line counts from the question and says "Still thinking…" after 9 s.
    const now = Date.now()
    messagesMock.mockReturnValue({
      status: "Exhausted",
      loadMore: vi.fn(),
      results: [
        { id: "u1", role: "user", text: "How much can I borrow?", _creationTime: now, status: "success" },
        { id: "a1", role: "assistant", text: "", _creationTime: now + 1, status: "streaming" },
      ],
    })

    render(<AskAIPageClient />)

    expect(screen.getByText("Thinking…")).toBeInTheDocument()
  })
})

it("reloads a persisted Aave APY chart and keeps same-symbol reserves on different chains", () => {
  messagesMock.mockReturnValue({
    status: "Exhausted",
    loadMore: vi.fn(),
    results: [{ id: "aave-1", role: "assistant", text: "These are Aave rates.", _creationTime: 2, status: "success" }],
  })
  partsMock.mockReturnValue([
    {
      messageId: "aave-1",
      parts: {
        visual: {
          kind: "aave_apy",
          label: "Aave USDC supply APY",
          value: "4.00%",
          delta: "+1.00 pp",
          points: [3, 4],
          timestamps: [1788912000000, 1788998400000],
          side: "supply",
          window: "week",
        },
        financialResults: [
          {
            kind: "market",
            payload: {
              markets: [],
              providerData: [
                {
                  source: "aave",
                  kind: "lending_market",
                  key: "v3:1:usdc",
                  data: { symbol: "USDC", market: "Aave v3 Ethereum", supplyApyPct: 4 },
                },
                {
                  source: "aave",
                  kind: "lending_market",
                  key: "v3:42161:usdc",
                  data: { symbol: "USDC", market: "Aave v3 Arbitrum", supplyApyPct: 3 },
                },
              ],
            },
          },
        ],
      },
    },
  ])
  render(<AskAIPageClient />)
  expect(screen.getByRole("img", { name: "Aave USDC supply APY: 4.00%" })).toBeInTheDocument()
  // One row per reserve: the venue column tells the two USDC rows apart, each marked as reference data.
  expect(screen.getByText("Aave v3 Ethereum")).toBeInTheDocument()
  expect(screen.getByText("Aave v3 Arbitrum")).toBeInTheDocument()
  expect(screen.getAllByText("Reference")).toHaveLength(2)
})
