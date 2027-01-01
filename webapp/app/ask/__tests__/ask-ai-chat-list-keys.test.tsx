import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const phone = vi.hoisted(() => ({ matches: true }))
vi.mock("@/app/lib/use-media-query", () => ({ useMediaQuery: () => phone.matches }))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (text: string) => text }) }))
vi.mock("../components/ask-ai-popups", () => ({ AskAIChatSearchDialog: () => null, AskAICheckinsDialog: () => null }))
vi.mock("../components/ask-ai-quota-card", () => ({ AskAIBetaNote: () => null, saveAskAIQuota: () => {} }))
vi.mock("../components/ask-ai-chat-menu", () => ({ AskAIChatMenu: ({ children }: { children: ReactNode }) => <>{children}</> }))

import { AskAIThreadList } from "../components/ask-ai-thread-list"

const THREADS = [
  { threadId: "t-1", title: "GHO rates", updatedAt: 3 },
  { threadId: "t-2", title: "Umbrella", updatedAt: 2 },
  { threadId: "t-3", title: "Loop fees", updatedAt: 1 },
]

function renderList(props: Partial<Parameters<typeof AskAIThreadList>[0]> = {}) {
  const onClose = vi.fn()
  const onSelectThread = vi.fn()
  render(
    <AskAIThreadList
      open
      activeThreadId="t-2"
      threads={THREADS}
      onClose={onClose}
      onNewThread={() => {}}
      onSelectThread={onSelectThread}
      onRenameThread={async () => {}}
      archivedThreads={[]}
      onArchiveThread={async () => {}}
      onUnarchiveThread={async () => {}}
      canLoadMore={false}
      onLoadMore={() => {}}
      canLoadMoreArchived={false}
      onLoadMoreArchived={() => {}}
      {...props}
    />,
  )
  return { onClose, onSelectThread }
}

beforeEach(() => {
  phone.matches = true
})
afterEach(cleanup)

describe("the chat list", () => {
  it("is a dialog on a phone, closed by Escape before Escape can leave Ask AI", () => {
    const { onClose } = renderList()
    const drawer = screen.getByRole("dialog", { name: "Ask AI thread history" })
    expect(drawer).toHaveAttribute("aria-modal", "true")
    const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })
    act(() => void window.dispatchEvent(escape))
    expect(onClose).toHaveBeenCalledTimes(1)
    // Ask AI's own Escape (leave the page) sees it taken.
    expect(escape.defaultPrevented).toBe(true)
  })

  it("is no dialog beside the chat on a wide screen", () => {
    phone.matches = false
    const { onClose } = renderList()
    expect(screen.queryByRole("dialog")).toBeNull()
    act(() => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })))
    expect(onClose).not.toHaveBeenCalled()
  })

  it("brings the archived chats into view when they open", () => {
    const scrolled = vi.fn()
    Element.prototype.scrollIntoView = scrolled
    renderList({ archivedThreads: [{ threadId: "t-9", title: "Old chat", updatedAt: 0 }] })
    fireEvent.click(screen.getByRole("button", { name: "Archived ({count})".replace("{count}", "1") }))
    expect(screen.getByTestId("ask-ai-archived")).toBeInTheDocument()
    expect(scrolled).toHaveBeenCalledWith({ block: "nearest", behavior: "smooth" })
  })
})
