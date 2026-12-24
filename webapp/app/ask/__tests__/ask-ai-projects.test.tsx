import type { ComponentProps } from "react"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (text: string) => text }) }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock("../components/ask-ai-popups", () => ({
  AskAIChatSearchDialog: () => null,
  AskAICheckinsDialog: () => null,
}))

import { AskAIThreadList, recentThreads } from "../components/ask-ai-thread-list"

afterEach(cleanup)

// F25 (Josue, 23 Dec): "group all their Uniswap in one place and all their balancer in another".
const UNISWAP = { projectId: "p-uni", name: "Uniswap" }
const BALANCER = { projectId: "p-bal", name: "Balancer" }
const THREADS = [
  { threadId: "t-uni", title: "Uniswap LP fees", updatedAt: 3, projectId: "p-uni" },
  { threadId: "t-loose", title: "What is Umbrella?", updatedAt: 2 },
  // A chat whose project was deleted (no longer listed) is back in Recents.
  { threadId: "t-orphan", title: "Old Curve chat", updatedAt: 1, projectId: "p-gone" },
]

function renderList(props: Partial<ComponentProps<typeof AskAIThreadList>> = {}) {
  const handlers = {
    onExpandProject: vi.fn(),
    onCreateProject: vi.fn(async () => "p-new"),
    onRenameProject: vi.fn(async () => {}),
    onDeleteProject: vi.fn(async () => {}),
    onMoveThread: vi.fn(async () => {}),
    onNewThreadInProject: vi.fn(),
    onSelectThread: vi.fn(),
    onArchiveThread: vi.fn(async () => {}),
  }
  render(
    <AskAIThreadList
      open
      activeThreadId={null}
      threads={THREADS}
      archivedThreads={[]}
      onClose={() => {}}
      onNewThread={() => {}}
      onRenameThread={async () => {}}
      onUnarchiveThread={async () => {}}
      canLoadMore={false}
      onLoadMore={() => {}}
      canLoadMoreArchived={false}
      onLoadMoreArchived={() => {}}
      projects={[UNISWAP, BALANCER]}
      projectChats={{}}
      expandedProjectIds={[]}
      {...handlers}
      {...props}
    />,
  )
  return handlers
}

function openMenu(button: HTMLElement) {
  fireEvent.pointerDown(button, { button: 0, ctrlKey: false })
  fireEvent.click(button)
}

/** The projects open beside the menu, from its "Move to project" row. */
async function openProjects() {
  fireEvent.click(await screen.findByRole("menuitem", { name: "Move to project" }))
}

const rowTitles = (root: HTMLElement) =>
  within(root)
    .queryAllByTestId("ask-ai-thread-row")
    .map((row) => row.querySelector("button")?.textContent)

describe("recentThreads", () => {
  it("leaves out chats in a listed project, keeps the rest, and changes nothing without projects", () => {
    expect(recentThreads(THREADS, [UNISWAP]).map((t) => t.threadId)).toEqual(["t-loose", "t-orphan"])
    expect(recentThreads(THREADS, undefined).map((t) => t.threadId)).toEqual(["t-uni", "t-loose", "t-orphan"])
  })
})

describe("Ask AI projects in the chat list", () => {
  it("lists Projects above Recents, and a project's chat only under its project", () => {
    renderList()
    const section = screen.getByTestId("ask-ai-projects")
    expect(within(section).getAllByTestId("ask-ai-project").map((row) => row.textContent)).toEqual(["Uniswap", "Balancer"])
    const aside = screen.getByRole("complementary", { name: "Ask AI thread history" })
    // Recents: the loose chat and the one whose project is gone, not the Uniswap chat.
    expect(rowTitles(aside)).toEqual(["What is Umbrella?", "Old Curve chat"])
    // Projects come first in the list.
    const recents = within(aside).getByText("Recents")
    expect(section.compareDocumentPosition(recents) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it("shows no Projects section on a backend without projects, and Recents lists every chat", () => {
    renderList({ projects: undefined })
    expect(screen.queryByTestId("ask-ai-projects")).not.toBeInTheDocument()
    expect(rowTitles(screen.getByRole("complementary", { name: "Ask AI thread history" }))).toHaveLength(3)
  })

  it("opens a project to list its chats; an empty one says so", () => {
    const { onExpandProject } = renderList()
    fireEvent.click(screen.getByRole("button", { name: "Uniswap" }))
    expect(onExpandProject).toHaveBeenCalledWith("p-uni", true)
    cleanup()

    const handlers = renderList({
      expandedProjectIds: ["p-uni", "p-bal"],
      projectChats: {
        "p-uni": { threads: [THREADS[0]!], canLoadMore: true },
        "p-bal": { threads: [], canLoadMore: false },
      },
    })
    const [uni, bal] = screen.getAllByTestId("ask-ai-project-chats")
    expect(rowTitles(uni!)).toEqual(["Uniswap LP fees"])
    expect(within(uni!).getByRole("button", { name: "Load older threads" })).toBeInTheDocument()
    expect(within(bal!).getByText("No chats yet")).toBeInTheDocument()
    fireEvent.click(within(uni!).getByRole("button", { name: "Uniswap LP fees" }))
    expect(handlers.onSelectThread).toHaveBeenCalledWith("t-uni")
    // Open, its button says so; a second click closes it.
    const toggle = screen.getByRole("button", { name: "Uniswap" })
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    fireEvent.click(toggle)
    expect(handlers.onExpandProject).toHaveBeenCalledWith("p-uni", false)
  })

  it("names a new project in place and opens it", async () => {
    const { onCreateProject, onExpandProject } = renderList()
    fireEvent.click(screen.getByTestId("ask-ai-new-project"))
    const field = screen.getByRole("textbox", { name: "Project name" })
    // An empty name cannot be saved.
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled()
    fireEvent.change(field, { target: { value: "  Aave  " } })
    fireEvent.submit(field.closest("form")!)
    await waitFor(() => expect(onCreateProject).toHaveBeenCalledWith("Aave"))
    await waitFor(() => expect(onExpandProject).toHaveBeenCalledWith("p-new", true))
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Project name" })).not.toBeInTheDocument())
  })

  it("a chat's menu moves it to a project, or to a new one", async () => {
    const { onMoveThread, onCreateProject } = renderList()
    const loose = screen.getByRole("button", { name: "What is Umbrella?" }).parentElement!
    openMenu(within(loose).getByRole("button", { name: "Chat options" }))
    expect(await screen.findByRole("menuitem", { name: "Rename" })).toBeInTheDocument()
    expect(screen.getByRole("menuitem", { name: "Archive" })).toBeInTheDocument()
    await openProjects()
    // A chat in no project has nothing to be removed from.
    expect(screen.queryByRole("menuitem", { name: "Remove from project" })).not.toBeInTheDocument()
    fireEvent.click(await screen.findByRole("menuitem", { name: "Balancer" }))
    await waitFor(() => expect(onMoveThread).toHaveBeenCalledWith("t-loose", "p-bal"))

    openMenu(within(screen.getByRole("button", { name: "What is Umbrella?" }).parentElement!).getByRole("button", { name: "Chat options" }))
    await openProjects()
    fireEvent.click(await screen.findByRole("menuitem", { name: "New project" }))
    const field = await screen.findByRole("textbox", { name: "Project name" })
    fireEvent.change(field, { target: { value: "Curve" } })
    fireEvent.submit(field.closest("form")!)
    await waitFor(() => expect(onCreateProject).toHaveBeenCalledWith("Curve"))
    await waitFor(() => expect(onMoveThread).toHaveBeenCalledWith("t-loose", "p-new"))
  })

  it("a chat in a project can leave it, and its own project is not offered again", async () => {
    const { onMoveThread } = renderList({
      expandedProjectIds: ["p-uni"],
      projectChats: { "p-uni": { threads: [THREADS[0]!], canLoadMore: false } },
    })
    const row = screen.getByRole("button", { name: "Uniswap LP fees" }).parentElement!
    openMenu(within(row).getByRole("button", { name: "Chat options" }))
    await openProjects()
    expect(await screen.findByRole("menuitem", { name: "Balancer" })).toBeInTheDocument()
    expect(screen.queryByRole("menuitem", { name: "Uniswap" })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("menuitem", { name: "Remove from project" }))
    await waitFor(() => expect(onMoveThread).toHaveBeenCalledWith("t-uni", null))
  })

  it("a project's menu starts a chat in it, renames it, and deletes it after a confirm that says its chats stay", async () => {
    const { onNewThreadInProject, onRenameProject, onDeleteProject } = renderList()
    const projectRow = () => screen.getByRole("button", { name: "Uniswap" }).parentElement!
    openMenu(within(projectRow()).getByRole("button", { name: "Project options" }))
    fireEvent.click(await screen.findByRole("menuitem", { name: "New chat" }))
    expect(onNewThreadInProject).toHaveBeenCalledWith("p-uni")

    openMenu(within(projectRow()).getByRole("button", { name: "Project options" }))
    fireEvent.click(await screen.findByRole("menuitem", { name: "Rename" }))
    const field = await screen.findByRole("textbox", { name: "Project name" })
    expect(field).toHaveValue("Uniswap")
    fireEvent.change(field, { target: { value: "Uniswap v4" } })
    fireEvent.submit(field.closest("form")!)
    await waitFor(() => expect(onRenameProject).toHaveBeenCalledWith("p-uni", "Uniswap v4"))

    await waitFor(() => expect(screen.getByRole("button", { name: "Uniswap" })).toBeInTheDocument())
    openMenu(within(projectRow()).getByRole("button", { name: "Project options" }))
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }))
    const dialog = await screen.findByTestId("ask-ai-delete-project")
    expect(within(dialog).getByText("Its chats stay and go back to Recents.")).toBeInTheDocument()
    expect(within(dialog).getByText("Uniswap")).toBeInTheDocument()
    // Nothing is deleted until the confirm.
    expect(onDeleteProject).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }))
    await waitFor(() => expect(onDeleteProject).toHaveBeenCalledWith("p-uni"))
    await waitFor(() => expect(screen.queryByTestId("ask-ai-delete-project")).not.toBeInTheDocument())
  })

  it("opens the project of the chat that is open", () => {
    const { onExpandProject } = renderList({ activeThreadId: "t-uni" })
    expect(onExpandProject).toHaveBeenCalledWith("p-uni", true)
  })
})

// F27 (Josue, 24 Dec): "Is this draggable on desktop at least? So you can drag to a specific project."
describe("dragging a chat into a project on desktop", () => {
  const desktop = (matches: boolean) =>
    vi.stubGlobal("matchMedia", (query: string) => ({ matches, media: query, addEventListener() {}, removeEventListener() {} }))
  afterEach(() => vi.unstubAllGlobals())
  const transfer = () => ({ setData: vi.fn(), getData: vi.fn(), effectAllowed: "", dropEffect: "", types: [] as string[] })
  const rowOf = (title: string) => screen.getByRole("button", { name: title }).closest<HTMLElement>("[data-testid=ask-ai-thread-row]")!
  const projectOf = (name: string) => screen.getByRole("button", { name }).closest<HTMLElement>("[data-testid=ask-ai-project]")!
  function drag(row: HTMLElement, target: HTMLElement) {
    const dataTransfer = transfer()
    fireEvent.dragStart(row, { dataTransfer })
    fireEvent.dragOver(target, { dataTransfer })
    fireEvent.drop(target, { dataTransfer })
    fireEvent.dragEnd(row, { dataTransfer })
    return dataTransfer
  }

  it("drops a Recents chat on a project, which opens, under the chat's own data type", async () => {
    desktop(true)
    const { onMoveThread, onExpandProject } = renderList()
    const row = rowOf("What is Umbrella?")
    expect(row).toHaveAttribute("draggable", "true")
    const dataTransfer = transfer()
    fireEvent.dragStart(row, { dataTransfer })
    // Not text: a drop on the message box writes nothing there.
    expect(dataTransfer.setData).toHaveBeenCalledWith("application/x-avana-chat", "t-loose")
    expect(row.className).toContain("opacity-50")
    fireEvent.dragOver(projectOf("Uniswap"), { dataTransfer })
    // The project under the pointer lights up.
    expect(screen.getByRole("button", { name: "Uniswap" }).parentElement!.className).toContain("ring-1")
    fireEvent.drop(projectOf("Uniswap"), { dataTransfer })
    await waitFor(() => expect(onMoveThread).toHaveBeenCalledWith("t-loose", "p-uni"))
    expect(onExpandProject).toHaveBeenCalledWith("p-uni", true)
    expect(rowOf("What is Umbrella?").className).not.toContain("opacity-50")
  })

  it("drops a project's chat on Recents to take it out, and its own project takes nothing", async () => {
    desktop(true)
    const { onMoveThread } = renderList({
      expandedProjectIds: ["p-uni"],
      projectChats: { "p-uni": { threads: [THREADS[0]!], canLoadMore: false } },
    })
    drag(rowOf("Uniswap LP fees"), projectOf("Uniswap"))
    expect(onMoveThread).not.toHaveBeenCalled()
    drag(rowOf("Uniswap LP fees"), screen.getByTestId("ask-ai-recents"))
    await waitFor(() => expect(onMoveThread).toHaveBeenCalledWith("t-uni", null))
    // A chat already in Recents has nothing to leave.
    onMoveThread.mockClear()
    drag(rowOf("What is Umbrella?"), screen.getByTestId("ask-ai-recents"))
    expect(onMoveThread).not.toHaveBeenCalled()
  })

  it("drops a chat on New project to name one and move the chat into it", async () => {
    desktop(true)
    const { onMoveThread, onCreateProject } = renderList()
    drag(rowOf("What is Umbrella?"), screen.getByTestId("ask-ai-new-project"))
    const field = await screen.findByRole("textbox", { name: "Project name" })
    fireEvent.change(field, { target: { value: "Umbrella" } })
    fireEvent.submit(field.closest("form")!)
    await waitFor(() => expect(onCreateProject).toHaveBeenCalledWith("Umbrella"))
    await waitFor(() => expect(onMoveThread).toHaveBeenCalledWith("t-loose", "p-new"))
  })

  it("starts no drag on a phone, where the chat's menu moves it", () => {
    desktop(false)
    const { onMoveThread } = renderList()
    const dataTransfer = drag(rowOf("What is Umbrella?"), projectOf("Uniswap"))
    expect(dataTransfer.setData).not.toHaveBeenCalled()
    expect(onMoveThread).not.toHaveBeenCalled()
  })
})

// A renamed chat's long title stacked three lines in the list (24 Dec QA): it is one line, cut with an ellipsis.
describe("a chat's title in the list", () => {
  it("stays on one line", () => {
    renderList({ threads: [{ threadId: "t-long", title: "A very long renamed chat title about Uniswap LP fees and Loop health factors", updatedAt: 1 }] })
    const title = screen.getByTestId("ask-ai-thread-title")
    expect(title).toHaveClass("truncate")
    expect(title.className).not.toContain("overflow-wrap:anywhere")
  })
})
