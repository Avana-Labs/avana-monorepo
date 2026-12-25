import type { ComponentProps } from "react"
import { cleanup, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (text: string) => text, language: "EN" }) }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock("../components/ask-ai-popups", () => ({ AskAIChatSearchDialog: () => null, AskAICheckinsDialog: () => null }))

import { AskAIThreadList } from "../components/ask-ai-thread-list"

afterEach(cleanup)

const chat = (threadId: string, title: string) => ({ threadId, title, updatedAt: 1 })
const actions = {
  pinnedIds: new Set(["t-pin"]),
  onPin: vi.fn(),
  onShare: vi.fn(),
  onCopyLink: vi.fn(),
  onDelete: vi.fn(),
}

function renderList(props: Partial<ComponentProps<typeof AskAIThreadList>> = {}) {
  render(
    <AskAIThreadList
      open
      activeThreadId={null}
      threads={[chat("t-pin", "Pinned one"), chat("t-1", "Loose one")]}
      archivedThreads={[]}
      onClose={() => {}}
      onNewThread={() => {}}
      onSelectThread={() => {}}
      onRenameThread={async () => {}}
      onArchiveThread={async () => {}}
      onUnarchiveThread={async () => {}}
      canLoadMore={false}
      onLoadMore={() => {}}
      canLoadMoreArchived={false}
      onLoadMoreArchived={() => {}}
      projects={[{ projectId: "p-1", name: "Uniswap" }]}
      projectChats={{}}
      expandedProjectIds={[]}
      onExpandProject={() => {}}
      onCreateProject={async () => "p-new"}
      onRenameProject={async () => {}}
      onDeleteProject={async () => {}}
      onMoveThread={async () => {}}
      chatActions={actions}
      pinnedThreads={[chat("t-pin", "Pinned one")]}
      {...props}
    />,
  )
}
const titles = (root: HTMLElement) =>
  within(root)
    .queryAllByTestId("ask-ai-thread-row")
    .map((row) => row.querySelector("button")?.textContent)

describe("the chat list's own groups", () => {
  it("lists a pinned chat once, above Projects", () => {
    renderList()
    const pinned = screen.getByTestId("ask-ai-pinned")
    expect(titles(pinned)).toEqual(["Pinned one"])
    expect(screen.getAllByText("Pinned one")).toHaveLength(1)
    expect(pinned.compareDocumentPosition(screen.getByTestId("ask-ai-projects")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it("shows no Pinned group without a pinned chat", () => {
    renderList({ pinnedThreads: [] })
    expect(screen.queryByTestId("ask-ai-pinned")).not.toBeInTheDocument()
  })
})
