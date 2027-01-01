import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// Rich parts now come from the separate `messageParts` query, not embedded in
// the streamed messages. partsMock feeds that query (and harmlessly also the
// quota query, which these tests don't assert on).
const partsMock = vi.fn<() => Array<{ messageId: string; parts: unknown }>>(() => [])
vi.mock("../components/ask-ai-side-panel", () => ({ AskAISidePanel: () => null, AskAIPositionChip: () => null, AskAISettingsMenu: () => null, ASK_AI_COMPOSE_EVENT: "ask-ai:compose", ASK_AI_OPEN_SETTINGS_EVENT: "ask-ai:open-settings" }))
vi.mock("convex/react", () => ({
  useAction: () => async () => ({ text: "Done" }),
  // A skipped query (the closed check-ins list) has no data, as in the app.
  useQuery: (_query: unknown, args?: unknown) => (args === "skip" ? undefined : partsMock()),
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

// The chat this tab had open: /ask itself lands on a new chat, so these tests reopen it.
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
    // The question's time takes no line of its own and shows on hover; the answer's copy, rating and time stay in view.
    expect(timestamps[0]).toHaveClass("absolute", "opacity-0", "group-hover/msg:opacity-100")
    const actions = screen.getByTestId("ask-ai-message-actions")
    expect(actions).not.toHaveClass("opacity-0")
    expect(actions).toHaveClass("gap-0", "text-[#8f8f8f]")
    // An answer read from history shows its row as it is; only one written on this page fades in.
    expect(actions).not.toHaveClass("animate-in")
    // The answer starts 52 px under the question's bubble: the list's 24 px gap and its own 28 px.
    expect(document.querySelector("[data-ask-ai-answer]")).toHaveClass("mt-7")
    // Its words a step smaller (14.5/24) and lighter, bold one step over them at the body's weight.
    expect(document.querySelector("[data-ask-ai-answer]")).toHaveClass("text-[14.5px]", "leading-6")
    expect(document.querySelector("[data-ask-ai-answer] .aui-md")).toHaveClass("[&_strong]:font-normal")
    // 32 px round buttons with 20 px icons.
    for (const button of Array.from(actions.querySelectorAll("button"))) {
      expect(button).toHaveClass("size-8", "rounded-full", "hover:bg-black/5")
      expect(button.querySelector("svg")).toHaveClass("size-5")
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
  const renderPortfolioAnswer = (question: string, text = "Your net value is $753,687.87.") => {
    messagesMock.mockReturnValue({
      status: "Exhausted",
      loadMore: vi.fn(),
      results: [
        { id: "u1", role: "user", text: question, _creationTime: 1, status: "success" },
        { id: "a1", role: "assistant", text, _creationTime: 2, status: "success" },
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
    // The amount sits in its own span, so it can follow the picked currency.
    expect(screen.getByText((_, node) => node?.tagName === "P" && node.textContent === "Your net value is $753,687.87.")).toBeInTheDocument()
    expect(screen.queryByRole("region", { name: "Your Avana portfolio" })).toBeNull()
  })

  it("shows a compact product table when asked to see the portfolio", () => {
    renderPortfolioAnswer("Show me my portfolio")
    expect(screen.getByRole("region", { name: "Your Avana portfolio" })).toBeInTheDocument()
    // The headline figures, then a row for each product.
    expect(screen.getAllByTestId("ask-ai-stat").length).toBeGreaterThan(0)
    expect(screen.getAllByTestId("ask-ai-result-row").length).toBeGreaterThan(0)
    expect(screen.getByText("$300,152.89")).toBeInTheDocument()
  })

  it("shows the app's holdings table in place of one the reply wrote", () => {
    renderPortfolioAnswer("what do I hold", "You hold a mix.\n\n| Category | Holdings |\n|---|---|\n| Earn | 13.01 wstETH, 209,416.60 ARB |\n| Loop | ETH / wstETH |\n\nMost of it is in Earn.")
    expect(screen.getByRole("region", { name: "Your Avana portfolio" })).toBeInTheDocument()
    expect(screen.queryByText("Category")).toBeNull()
    expect(screen.queryByText(/209,416/)).toBeNull()
    expect(screen.getByText("You hold a mix.")).toBeInTheDocument()
    expect(screen.getByText("Most of it is in Earn.")).toBeInTheDocument()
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
    // The sentence carries ETH's icon in front of the name, so it reads across a few elements.
    expect(screen.getByText((_, element) => element?.tagName === "P" && element.textContent === "ETH is $4,321.")).toBeInTheDocument()
    expect(screen.getAllByTestId("ask-ai-token")[0]).toHaveTextContent("ETH")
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
    const row = screen.getByTestId("ask-ai-result-row")
    expect(row).toHaveTextContent("AAVE")
    expect(row).toHaveTextContent("7.56% APY")
    expect(row).toHaveTextContent("TVL $101.01M")
    // The lone token-price row is dropped once a richer market row exists.
    expect(screen.queryByText("$123.38")).not.toBeInTheDocument()
  })

  it("shows no data-check note under an answer, even one saved with flagged figures", () => {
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
      return screen.queryByText(/Not found in your data/)
    }
    expect(answer({ unverifiedFigures: ["$224,100", "9.2%"] })).toBeNull()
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
