import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (text: string) => text, language: "EN" }) }))

import { ROW_MENU_ITEM, ROW_MENU_PANEL } from "@/app/lib/ui/row-menu"
import { AskAIChatMenu, type AskAIChatActions, type AskAIChatPlace } from "../components/ask-ai-chat-menu"
import { AskAIChatDialogs, type AskAIChatDialog, type AskAIChatDialogActions } from "../components/ask-ai-chat-dialogs"

const CHAT = { threadId: "t-1", title: "LP fees", projectId: "p-uni" }
const PROJECTS = [
  { projectId: "p-uni", name: "Uniswap" },
  { projectId: "p-bal", name: "Balancer" },
]

const phone = (matches: boolean) =>
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: matches && query.includes("max-width"), media: query, addEventListener() {}, removeEventListener() {} }))

beforeEach(() => phone(false))
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function openMenu({ actions, place, bare }: { actions?: Partial<AskAIChatActions>; place?: AskAIChatPlace; bare?: boolean } = {}) {
  const handlers = {
    onPin: vi.fn(),
    onShare: vi.fn(),
    onCopyLink: vi.fn(),
    onDelete: vi.fn(),
    onRename: vi.fn(),
    onArchive: vi.fn(),
    onMove: vi.fn(),
    onNewProject: vi.fn(),
  }
  const { onRename, onArchive, onMove, onNewProject, ...chat } = handlers
  const base = { pinnedIds: new Set<string>(), onCopyLink: chat.onCopyLink, onDelete: chat.onDelete }
  render(
    <AskAIChatMenu
      chat={CHAT}
      place={place}
      actions={bare ? base : { ...base, ...chat, ...actions }}
      projects={PROJECTS}
      onRename={onRename}
      onArchive={onArchive}
      onMove={onMove}
      onNewProject={onNewProject}
    >
      <button type="button">Chat options</button>
    </AskAIChatMenu>,
  )
  const button = screen.getByRole("button", { name: "Chat options" })
  fireEvent.pointerDown(button, { button: 0, ctrlKey: false })
  fireEvent.click(button)
  return handlers
}

const menu = () => screen.getByTestId("ask-ai-chat-menu")
const names = () => within(menu()).getAllByRole("menuitem").map((item) => item.querySelector("span")?.textContent)

describe("a chat's menu", () => {
  it("lists its entries in ChatGPT's order and groups, in the table rows' menu look", () => {
    openMenu()
    expect(names()).toEqual(["Pin", "Rename", "Share", "Copy link", "Move to project", "Archive", "Delete"])
    expect(within(menu()).getAllByRole("group").map((group) => within(group).getAllByRole("menuitem").length)).toEqual([4, 1, 2])
    expect(within(menu()).getAllByRole("separator")).toHaveLength(2)
    for (const token of ["bg-background", "border-border", "rounded-xl", "menu-morph"]) {
      expect(ROW_MENU_PANEL).toContain(token)
      expect(menu()).toHaveClass(token)
    }
    const rename = screen.getByRole("menuitem", { name: "Rename" })
    expect(ROW_MENU_ITEM).toContain("data-[highlighted]:bg-hover")
    expect(rename).toHaveClass("data-[highlighted]:bg-hover", "[@media(pointer:coarse)]:min-h-11")
    expect(screen.getByRole("menuitem", { name: "Delete" })).toHaveClass("text-danger")
  })

  it.each([
    ["p", "onPin", ["t-1", true]],
    ["R", "onRename", []],
    ["a", "onArchive", []],
  ] as const)("the key %s picks its entry and closes the menu", async (key, handler, args) => {
    const handlers = openMenu()
    fireEvent.keyDown(menu(), { key })
    expect(handlers[handler]).toHaveBeenCalledExactlyOnceWith(...args)
    await waitFor(() => expect(screen.queryByTestId("ask-ai-chat-menu")).not.toBeInTheDocument())
  })

  it("the keys work from a keyboard in another script, and never with Ctrl held", () => {
    const handlers = openMenu()
    fireEvent.keyDown(menu(), { key: "p", code: "KeyP", ctrlKey: true })
    expect(handlers.onPin).not.toHaveBeenCalled()
    fireEvent.keyDown(menu(), { key: "з", code: "KeyP" })
    expect(handlers.onPin).toHaveBeenCalledOnce()
  })

  it("a pinned chat offers Unpin", () => {
    const handlers = openMenu({ actions: { pinnedIds: new Set(["t-1"]) } })
    fireEvent.click(screen.getByRole("menuitem", { name: "Unpin" }))
    expect(handlers.onPin).toHaveBeenCalledWith("t-1", false)
  })

  it("a backend without the new functions leaves out Pin and Share", () => {
    openMenu({ bare: true })
    expect(names()).toEqual(["Rename", "Copy link", "Move to project", "Archive", "Delete"])
  })

  it("on a phone the projects take the menu's place, with a row back", () => {
    phone(true)
    const handlers = openMenu()
    fireEvent.click(screen.getByRole("menuitem", { name: "Move to project" }))
    expect(names()).toEqual(["Back", "Balancer", "New project", "Remove from project"])
    fireEvent.click(screen.getByRole("menuitem", { name: "Back" }))
    expect(names()[0]).toBe("Pin")
    fireEvent.click(screen.getByRole("menuitem", { name: "Move to project" }))
    fireEvent.click(screen.getByRole("menuitem", { name: "Balancer" }))
    expect(handlers.onMove).toHaveBeenCalledWith("p-bal")
  })
})

function openDialog(dialog: AskAIChatDialog, over: Partial<AskAIChatDialogActions> = {}) {
  const actions = {
    shareOf: vi.fn(() => undefined),
    onShare: vi.fn(async () => ({ token: "ab12", sharedAt: 1 })),
    onStopSharing: vi.fn(async () => {}),
    onCopy: vi.fn(),
    onDelete: vi.fn(async () => {}),
    onNewProject: vi.fn(async () => {}),
    ...over,
  }
  const onClose = vi.fn()
  render(<AskAIChatDialogs dialog={dialog} onClose={onClose} actions={actions} />)
  return { actions, onClose }
}
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }))

describe("a chat's pop-ups", () => {
  it("shares only on Create link, then copies and stops the link", async () => {
    const { actions } = openDialog({ kind: "share", chat: CHAT })
    expect(screen.getByText(/Anyone with the link can read this chat up to now/)).toBeInTheDocument()
    expect(actions.onShare).not.toHaveBeenCalled()
    expect(screen.queryByTestId("ask-ai-share-url")).not.toBeInTheDocument()
    press("Create link")
    const url = `${window.location.origin}/share/ab12`
    await waitFor(() => expect(screen.getByTestId("ask-ai-share-url")).toHaveValue(url))
    press("Copy")
    expect(actions.onCopy).toHaveBeenCalledWith(url, "Link copied")
    press("Stop sharing")
    await waitFor(() => expect(screen.getByRole("button", { name: "Create link" })).toBeInTheDocument())
    expect(actions.onStopSharing).toHaveBeenCalledWith("t-1")
  })

  it("deletes only after the confirm, and says so when it fails", async () => {
    const onDelete = vi.fn(async () => {})
    onDelete.mockRejectedValueOnce(new Error("no"))
    const { onClose } = openDialog({ kind: "delete", chat: CHAT }, { onDelete })
    expect(onDelete).not.toHaveBeenCalled()
    press("Delete")
    expect(await screen.findByRole("alert")).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
    press("Delete")
    await waitFor(() => expect(onClose).toHaveBeenCalled())
  })
})
