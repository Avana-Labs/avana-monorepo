import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * A saved chat, rendered by the page from fixture data (nothing is sent): a question with its image, and an answer
 * whose run carries the backend's `price_chart` widget.
 */
// One stable array: a fresh [] on every read would look like new data each render.
const NO_PARTS: Array<{ messageId: string; parts: unknown }> = []
const partsMock = vi.fn<() => Array<{ messageId: string; parts: unknown }>>(() => NO_PARTS)
vi.mock("../components/ask-ai-side-panel", () => ({ AskAISidePanel: () => null, AskAIPositionChip: () => null, AskAISettingsMenu: () => null, ASK_AI_COMPOSE_EVENT: "ask-ai:compose", ASK_AI_OPEN_SETTINGS_EVENT: "ask-ai:open-settings" }))
vi.mock("convex/react", () => ({
  useAction: () => async () => ({ text: "Done" }),
  useQuery: () => partsMock(),
  usePaginatedQuery: () => ({
    results: [{ threadId: "thread-test", title: "T", status: "active", updatedAt: 1 }],
    status: "Exhausted",
    loadMore: vi.fn(),
  }),
  useMutation: () => async () => ({ threadId: "thread-test", title: "New Chat" }),
}))
const messagesMock = vi.fn()
vi.mock("@convex-dev/agent/react", () => ({ useUIMessages: () => messagesMock() }))

import { AskAIPageClient, messageFileChips, messageImageUrls, userImageUrls } from "../ask-ai-page-client"

// The chat this tab had open: /ask itself lands on a new chat (23 Dec deep dive), so these tests reopen it.
beforeEach(() => window.sessionStorage.setItem("avana.ask-ai.active-thread", "thread-test"))
afterEach(() => {
  cleanup()
  window.sessionStorage.clear()
  messagesMock.mockReset()
  partsMock.mockReset()
  partsMock.mockReturnValue(NO_PARTS)
})

const IMAGE = "https://example.convex.cloud/api/storage/0b3c-image"
const DOC = "https://example.convex.cloud/api/storage/0b3c-doc"
const DAY = 86_400_000

describe("Ask AI thread: images and price charts", () => {
  it("shows the image a question was sent with (askAI.messageImages), in its bubble", () => {
    messagesMock.mockReturnValue({
      status: "Exhausted",
      loadMore: vi.fn(),
      results: [{ id: "u1", role: "user", text: "What does this chart say?", _creationTime: 1, status: "success" }],
    })
    // Every query in this file reads partsMock; the rich-parts reader ignores this row and the images reader takes it.
    partsMock.mockReturnValue([
      {
        promptMessageId: "u1",
        images: [
          { storageId: "kg1", url: IMAGE, contentType: "image/png" },
          { storageId: "kg2", url: null, contentType: "image/png" },
        ],
      },
    ] as unknown as Array<{ messageId: string; parts: unknown }>)
    render(<AskAIPageClient />)
    const images = screen.getByTestId("ask-ai-user-images")
    // The pruned one (url null) is left out.
    expect(images.querySelector("img")).toHaveAttribute("src", IMAGE)
    // A tap opens it in the viewer over the chat, not a new tab (24 Dec).
    fireEvent.click(within(images).getByRole("button", { name: "Open image" }))
    expect(screen.getByTestId("ask-ai-image-viewer-image")).toHaveAttribute("src", IMAGE)
    expect(screen.getByText("What does this chart say?")).toBeInTheDocument()
  })

  it("shows a PDF sent with a question as a chip with its name, not as a picture", () => {
    messagesMock.mockReturnValue({
      status: "Exhausted",
      loadMore: vi.fn(),
      results: [{ id: "u1", role: "user", text: "Summarise this", _creationTime: 1, status: "success" }],
    })
    partsMock.mockReturnValue([
      {
        promptMessageId: "u1",
        images: [
          { storageId: "kg1", url: IMAGE, contentType: "image/png" },
          { storageId: "kg2", url: DOC, contentType: "application/pdf", name: "report.pdf" },
        ],
      },
    ] as unknown as Array<{ messageId: string; parts: unknown }>)
    render(<AskAIPageClient />)
    const files = screen.getByTestId("ask-ai-user-files")
    expect(within(files).getByRole("link", { name: "Open file: report.pdf" })).toHaveAttribute("href", DOC)
    expect(within(files).getByText("report.pdf")).toBeInTheDocument()
    expect(files.querySelector("img")).toBeNull()
    expect(screen.getByTestId("ask-ai-user-images").querySelectorAll("img")).toHaveLength(1)
  })

  it("draws an answer's saved price chart (richParts.widgets), with the mode-run cards off", async () => {
    messagesMock.mockReturnValue({
      status: "Exhausted",
      loadMore: vi.fn(),
      results: [
        { id: "u1", role: "user", text: "Chart ETH, 30 days", _creationTime: 1, status: "success" },
        { id: "a1", role: "assistant", text: "ETH rose 10% over 30 days.", _creationTime: 2, status: "success" },
      ],
    })
    partsMock.mockReturnValue([
      {
        messageId: "a1",
        parts: {
          widgets: [
            {
              type: "price_chart",
              range: "30D",
              currency: "usd",
              asOf: 30 * DAY,
              series: [
                {
                  symbol: "ETH",
                  name: "Ethereum",
                  coingeckoId: "ethereum",
                  tradingViewSymbol: "BINANCE:ETHUSDT",
                  points: Array.from({ length: 31 }, (_, i) => ({ t: i * DAY, v: 3000 + i * 10 })),
                },
              ],
            },
          ],
        },
      },
    ])
    render(<AskAIPageClient />)
    expect(await screen.findByTestId("ask-ai-price-chart")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: /Open in TradingView/ })).toBeInTheDocument()
    // The position cards stay off.
    expect(screen.queryByTestId("ask-ai-run-cards")).not.toBeInTheDocument()
  })
})

describe("messageImageUrls", () => {
  it("maps each question to its stored image URLs, leaving out pruned ones and other rows", () => {
    const byMessage = messageImageUrls([
      { promptMessageId: "m1", images: [{ storageId: "a", url: IMAGE, contentType: "image/png" }] },
      { promptMessageId: "m2", images: [{ storageId: "b", url: null, contentType: "image/png" }] },
      { promptMessageId: "m3", images: [{ storageId: "c", url: "javascript:alert(1)", contentType: "image/png" }] },
      { messageId: "m4", parts: {} },
    ])
    expect([...byMessage]).toEqual([["m1", [IMAGE]]])
  })

  it("leaves files that are not images to messageFileChips, which names them", () => {
    const rows = [
      {
        promptMessageId: "m1",
        images: [
          { storageId: "a", url: IMAGE, contentType: "image/png" },
          { storageId: "b", url: DOC, contentType: "application/pdf", name: "report.pdf" },
          { storageId: "c", url: DOC, contentType: "text/markdown" },
          { storageId: "d", url: null, contentType: "text/csv", name: "gone.csv" },
        ],
      },
    ]
    expect([...messageImageUrls(rows)]).toEqual([["m1", [IMAGE]]])
    expect([...messageFileChips(rows)]).toEqual([
      ["m1", [{ url: DOC, name: "report.pdf" }, { url: DOC, name: "File" }]],
    ])
  })
})

describe("userImageUrls", () => {
  it("reads image file parts only, with a safe URL", () => {
    expect(
      userImageUrls([
        { type: "text", text: "hi" },
        { type: "file", mediaType: "image/webp", url: IMAGE },
        { type: "file", mediaType: "application/pdf", url: "https://x/doc.pdf" },
        { type: "file", mediaType: "image/png", url: "javascript:alert(1)" },
      ]),
    ).toEqual([IMAGE])
    expect(userImageUrls(undefined)).toEqual([])
  })
})
