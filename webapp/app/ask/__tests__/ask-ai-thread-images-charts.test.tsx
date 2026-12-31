import { cleanup } from "@testing-library/react"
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
  // A skipped query (the closed check-ins list) has no data, as in the app.
  useQuery: (_query: unknown, args?: unknown) => (args === "skip" ? undefined : partsMock()),
  usePaginatedQuery: () => ({
    results: [{ threadId: "thread-test", title: "T", status: "active", updatedAt: 1 }],
    status: "Exhausted",
    loadMore: vi.fn(),
  }),
  useMutation: () => async () => ({ threadId: "thread-test", title: "New Chat" }),
}))
const messagesMock = vi.fn()
vi.mock("@convex-dev/agent/react", () => ({ useUIMessages: () => messagesMock() }))

import { messageFileChips, messageImageUrls, userImageUrls } from "../ask-ai-page-client"

// The chat this tab had open: /ask itself lands on a new chat, so these tests reopen it.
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
