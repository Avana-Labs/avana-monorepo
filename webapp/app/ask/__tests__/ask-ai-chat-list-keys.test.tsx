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
  it("is a dialog on a phone, closed by Escape", () => {
    const { onClose } = renderList()
    const drawer = screen.getByRole("dialog", { name: "Ask AI thread history" })
    expect(drawer).toHaveAttribute("aria-modal", "true")
    const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })
    act(() => void window.dispatchEvent(escape))
    expect(onClose).toHaveBeenCalledTimes(1)
    // Other Escape handlers see it taken.
    expect(escape.defaultPrevented).toBe(true)
    expect(screen.getByRole("button", { name: "Close sidebar" })).toHaveAttribute("aria-expanded", "true")
  })

  it("is no dialog beside the chat on a wide screen", () => {
    phone.matches = false
    const { onClose } = renderList()
    expect(screen.queryByRole("dialog")).toBeNull()
    act(() => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })))
    expect(onClose).not.toHaveBeenCalled()
  })

  it("lists chats as links to them, the open one marked, and opens a chat here on a plain click", () => {
    const { onSelectThread } = renderList()
    const link = screen.getByRole("link", { name: "Loop fees" })
    expect(link).toHaveAttribute("href", "/ask?chat=t-3")
    expect(screen.getByRole("link", { name: "Umbrella" })).toHaveAttribute("aria-current", "page")
    fireEvent.click(link)
    expect(onSelectThread).toHaveBeenCalledWith("t-3")
    onSelectThread.mockClear()
    // The browser would open the chat in a new tab; the test page stays where it is.
    const stay = (event: Event) => event.preventDefault()
    document.addEventListener("click", stay)
    fireEvent.click(link, { ctrlKey: true })
    document.removeEventListener("click", stay)
    expect(onSelectThread).not.toHaveBeenCalled()
  })

  it("is one Tab stop: the arrows go from chat to chat and to a chat's options", () => {
    renderList()
    const links = THREADS.map((thread) => screen.getByRole("link", { name: thread.title }))
    const menus = screen.getAllByRole("button", { name: "Chat options" })
    // The open chat is the stop; every "…" is reached with →.
    expect(links.map((link) => link.tabIndex)).toEqual([-1, 0, -1])
    expect(menus.every((menu) => menu.tabIndex === -1)).toBe(true)
    links[1]!.focus()
    fireEvent.keyDown(links[1]!, { key: "ArrowDown" })
    expect(document.activeElement).toBe(links[2])
    expect(links.map((link) => link.tabIndex)).toEqual([-1, -1, 0])
    fireEvent.keyDown(links[2]!, { key: "Home" })
    expect(document.activeElement).toBe(links[0])
    fireEvent.keyDown(links[0]!, { key: "ArrowRight" })
    expect(document.activeElement).toBe(menus[0])
    fireEvent.keyDown(menus[0]!, { key: "ArrowLeft" })
    expect(document.activeElement).toBe(links[0])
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
