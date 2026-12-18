import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock("../components/ask-ai-popups", () => ({
  AskAIChatSearchDialog: ({ open }: { open: boolean }) => (open ? <div data-testid="search-dialog" /> : null),
  AskAICheckinsDialog: ({ open }: { open: boolean }) => (open ? <div data-testid="checkins-dialog" /> : null),
}))

import { AskAILoadingBody } from "../components/ask-ai-skeleton"
import { AskAIThreadList } from "../components/ask-ai-thread-list"

afterEach(cleanup)

const list = (
  <AskAIThreadList
    open
    activeThreadId={null}
    threads={[]}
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
  />
)

describe("a click made while Ask AI is still loading", () => {
  it("on Check-ins opens the Check-ins pop-up once the page is live", () => {
    const loading = render(<AskAILoadingBody />)
    screen.getByTestId("ask-ai-loading-checkins").click()
    loading.unmount()
    render(list)
    expect(screen.getByTestId("checkins-dialog")).toBeInTheDocument()
    expect(screen.queryByTestId("search-dialog")).not.toBeInTheDocument()
  })

  it("on Search opens Search; with no early click nothing opens", () => {
    const loading = render(<AskAILoadingBody />)
    screen.getByTestId("ask-ai-loading-search").click()
    loading.unmount()
    const live = render(list)
    expect(screen.getByTestId("search-dialog")).toBeInTheDocument()
    live.unmount()
    render(list)
    expect(screen.queryByTestId("search-dialog")).not.toBeInTheDocument()
    expect(screen.queryByTestId("checkins-dialog")).not.toBeInTheDocument()
  })
})
