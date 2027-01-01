import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (text: string) => text, language: "EN" }) }))
import { AskAIChatDialogs, type AskAIChatDialog, type AskAIChatDialogActions } from "../components/ask-ai-chat-dialogs"

const CHAT = { threadId: "t-1", title: "LP fees", projectId: "p-uni" }

const phone = (matches: boolean) =>
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: matches && query.includes("max-width"), media: query, addEventListener() {}, removeEventListener() {} }))

beforeEach(() => phone(false))
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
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
  it("closes the share pop-up from its close button", () => {
    const { onClose } = openDialog({ kind: "share", chat: CHAT })
    expect(screen.getByRole("button", { name: "Create link" })).toBeInTheDocument()
    press("Close")
    expect(onClose).toHaveBeenCalledTimes(1)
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
