import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useState } from "react"

/**
 * The composer's images and its message count, with the upload replaced by fakes: the backend's upload-URL mutation
 * (`api.askAI.generateImageUploadUrl`) and the browser's POST to that URL. A GIF goes up as it is (no canvas), so jsdom
 * needs no image decoder.
 */
const uploadUrl = vi.fn(async () => "https://upload.test/api/storage/upload?token=t")
vi.mock("convex/react", () => ({ useMutation: () => uploadUrl }))
vi.mock("../components/ask-ai-side-panel", () => ({
  ASK_AI_COMPOSE_EVENT: "ask-ai:compose",
  AskAIPositionChip: () => null,
  AskAISettingsMenu: () => null,
}))

import { Composer } from "../components/ask-ai-thread"

class FakeXHR {
  static all: FakeXHR[] = []
  upload: { onprogress: ((event: { lengthComputable: boolean; loaded: number; total: number }) => void) | null } = { onprogress: null }
  status = 0
  responseText = ""
  url = ""
  headers: Record<string, string> = {}
  body: unknown
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  onabort: (() => void) | null = null
  open(_method: string, url: string) {
    this.url = url
  }
  setRequestHeader(key: string, value: string) {
    this.headers[key] = value
  }
  send(body: unknown) {
    this.body = body
    FakeXHR.all.push(this)
  }
  abort() {
    this.onabort?.()
  }
  progress(fraction: number) {
    this.upload.onprogress?.({ lengthComputable: true, loaded: fraction * 100, total: 100 })
  }
  respond(status: number, body: unknown) {
    this.status = status
    this.responseText = JSON.stringify(body)
    this.onload?.()
  }
}

let urlCount = 0
const revoke = vi.fn()

beforeEach(() => {
  FakeXHR.all = []
  urlCount = 0
  vi.stubGlobal("XMLHttpRequest", FakeXHR)
  URL.createObjectURL = vi.fn(() => `blob:local-${++urlCount}`)
  URL.revokeObjectURL = revoke
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  revoke.mockReset()
  uploadUrl.mockClear()
})

const gif = (name = "chart.gif", size = 1_000) => new File([new Uint8Array(size)], name, { type: "image/gif" })

function Chat({ onSend, remaining = null, resetsAt = null }: { onSend: (...args: unknown[]) => void; remaining?: number | null; resetsAt?: number | null }) {
  const [value, setValue] = useState("")
  return (
    <Composer
      running={false}
      value={value}
      onChange={setValue}
      onSend={onSend}
      onCancel={() => {}}
      disabled={remaining === 0}
      resetsAt={resetsAt}
      disabled={remaining === 0}
    />
  )
}

function pick(files: File[]) {
  const input = screen.getByTestId("ask-ai-attach-input") as HTMLInputElement
  Object.defineProperty(input, "files", { value: files, configurable: true })
  fireEvent.change(input)
}

describe("Ask AI composer images", () => {
  it("uploads a picked image with progress and sends its storage id with the message", async () => {
    const onSend = vi.fn()
    render(<Chat onSend={onSend} />)
    expect(screen.getByRole("button", { name: "Attach file" })).toBeEnabled()

    pick([gif()])
    expect(screen.getByRole("listitem")).toHaveAttribute("data-status", "preparing")
    await waitFor(() => expect(FakeXHR.all).toHaveLength(1))
    const xhr = FakeXHR.all[0]!
    expect(uploadUrl).toHaveBeenCalledWith({})
    expect(xhr.url).toBe("https://upload.test/api/storage/upload?token=t")
    expect(xhr.headers["Content-Type"]).toBe("image/gif")
    act(() => xhr.progress(0.5))
    expect(screen.getByRole("progressbar", { name: "Uploading image" })).toHaveAttribute("aria-valuenow", "50")

    // Send waits for the upload.
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "What does this chart say?" } })
    expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled()
    await act(async () => xhr.respond(200, { storageId: "kg_storage_1" }))
    expect(screen.getByRole("listitem")).toHaveAttribute("data-status", "ready")
    expect(screen.getByRole("textbox")).toHaveAttribute("placeholder", "Ask about your image…")

    fireEvent.click(screen.getByRole("button", { name: "Send message" }))
    expect(onSend).toHaveBeenCalledWith("What does this chart say?", [{ storageId: "kg_storage_1", previewUrl: "blob:local-1" }])
    // The tray empties; the sent image's URL now belongs to the message, so it is not revoked.
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument()
    expect(revoke).not.toHaveBeenCalled()
  })

  it("uploads a PDF as it is, shows it as a chip with its name, and sends its name and type", async () => {
    const onSend = vi.fn()
    render(<Chat onSend={onSend} />)
    const pdf = new File(["%PDF-1.7"], "report.pdf", { type: "application/pdf" })
    pick([pdf])
    const item = screen.getByRole("listitem")
    expect(item).toHaveAttribute("data-kind", "file")
    expect(item).toHaveTextContent("report.pdf")
    expect(item.querySelector("img")).toBeNull()
    await waitFor(() => expect(FakeXHR.all).toHaveLength(1))
    const xhr = FakeXHR.all[0]!
    // Not re-encoded: the picked file itself goes up.
    expect(xhr.body).toBe(pdf)
    expect(xhr.headers["Content-Type"]).toBe("application/pdf")
    expect(screen.getByRole("progressbar", { name: "Uploading file" })).toBeInTheDocument()
    await act(async () => xhr.respond(200, { storageId: "kg_pdf" }))
    expect(screen.getByRole("textbox")).toHaveAttribute("placeholder", "Ask about your file…")
    fireEvent.click(screen.getByRole("button", { name: "Send message" }))
    expect(onSend).toHaveBeenCalledWith("", [
      { storageId: "kg_pdf", previewUrl: "blob:local-1", name: "report.pdf", contentType: "application/pdf" },
    ])
  })

  it("refuses a file over 50 MB, and a file that takes the message past 50 MB, before uploading it", async () => {
    const sized = (name: string, type: string, size: number) => {
      const file = new File(["x"], name, { type })
      Object.defineProperty(file, "size", { value: size })
      return file
    }
    const MB = 1024 * 1024
    render(<Chat onSend={vi.fn()} />)
    pick([sized("huge.pdf", "application/pdf", 50 * MB + 1)])
    expect(screen.getByRole("alert")).toHaveTextContent("Files up to 50 MB each")
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument()

    pick([sized("a.pdf", "application/pdf", 30 * MB)])
    expect(screen.getAllByRole("listitem")).toHaveLength(1)
    pick([sized("b.csv", "text/csv", 30 * MB)])
    expect(screen.getByRole("alert")).toHaveTextContent("Up to 50 MB of files per message")
    expect(screen.getAllByRole("listitem")).toHaveLength(1)
    await waitFor(() => expect(FakeXHR.all).toHaveLength(1))
  })
})

describe("Ask AI composer message count", () => {

  it("at none, says when the messages come back and turns the composer off", () => {
    const resetsAt = new Date(2026, 11, 23, 17, 5).getTime()
    render(<Chat onSend={vi.fn()} remaining={0} resetsAt={resetsAt} />)
    expect(screen.getByRole("textbox")).toBeDisabled()
    expect(screen.getByRole("textbox").getAttribute("placeholder")).toMatch(/^Messages reset at 5:05\sPM$/)
    expect(screen.getByRole("button", { name: "Attach file" })).toBeDisabled()
  })
})
