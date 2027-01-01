// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
/** Ask AI's file list and how each file reaches OpenAI: the request body the provider builds, not a live call. */
import { createOpenAI } from "@ai-sdk/openai"
import { generateText } from "ai"
import { register as registerAgent } from "@convex-dev/agent/test"
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test"
import { convexTest } from "convex-test"
import { describe, expect, it } from "vitest"
import { api, internal } from "../../convex/_generated/api"
import schema from "../../convex/schema"
import { attachmentParts, keepAttachmentUrls } from "../../convex/lib/askAI/attachments"
import { ASK_AI_FILE_TYPES, askAIFileTypeFor, isAskAIFileType } from "../../convex/lib/askAI/config"
import { attachmentNotes, FILE_NOTE, IMAGE_NOTE } from "../../convex/askAIAgent"

const modules = import.meta.glob("../../convex/**/*.*s")
/** Types a browser renders as a page and runs scripts in when its URL is opened. */
const ACTIVE_TYPES = ["text/html", "application/xhtml+xml", "text/xml", "application/xml", "image/svg+xml"]

/** The body OpenAI would get for one question with these files (the fake fetch refuses, so nothing is sent). */
async function requestBody(files: Array<{ url: string; contentType: string; name?: string }>) {
  let body: { input?: Array<{ role?: string; content?: unknown[] }> } | undefined
  const openai = createOpenAI({
    apiKey: "test-key",
    fetch: async (_url, init) => {
      body = JSON.parse(String(init?.body))
      return new Response(JSON.stringify({ error: { message: "test stop" } }), { status: 400 })
    },
  })
  await generateText({
    model: openai.responses("gpt-test"),
    maxRetries: 0,
    messages: [{ role: "user", content: [{ type: "text", text: "Read these" }, ...attachmentParts(files)] }],
    experimental_download: keepAttachmentUrls,
  }).catch(() => undefined)
  return body
}

describe("Ask AI file types", () => {
  it("matches by extension first, then by the browser's type, and stores each under its listed type", () => {
    expect(askAIFileTypeFor("notes.md", "")).toBe("text/markdown")
    expect(askAIFileTypeFor("notes.md", "text/plain")).toBe("text/markdown")
    expect(askAIFileTypeFor("Report.PDF", "")).toBe("application/pdf")
    expect(askAIFileTypeFor("table.tsv", "text/tab-separated-values")).toBe("text/tsv")
    expect(askAIFileTypeFor("app.ts", "video/mp2t")).toBe("text/x-typescript")
    expect(askAIFileTypeFor("paste", "image/png")).toBe("image/png")
    expect(askAIFileTypeFor("deck.pptx", "")).toBe("application/vnd.openxmlformats-officedocument.presentationml.presentation")
    expect(askAIFileTypeFor("archive.zip", "application/zip")).toBeNull()
    expect(askAIFileTypeFor("movie.mp4", "video/mp4")).toBeNull()
    expect(askAIFileTypeFor("setup.exe", "")).toBeNull()
  })

  it("lists each type once, with dotted lower-case extensions", () => {
    const mimes = ASK_AI_FILE_TYPES.map((row) => row.mime)
    expect(new Set(mimes).size).toBe(mimes.length)
    const extensions = ASK_AI_FILE_TYPES.flatMap((row) => row.extensions)
    expect(new Set(extensions).size).toBe(extensions.length)
    for (const extension of extensions) expect(extension).toMatch(/^\.[a-z0-9+]+$/)
    expect(isAskAIFileType("text/markdown; charset=utf-8")).toBe(true)
    expect(isAskAIFileType("application/zip")).toBe(false)
  })
})

describe("no stored file runs in a browser", () => {
  it("stores XML as plain text, so opening one shows its source; the model reads it the same", () => {
    expect(askAIFileTypeFor("feed.xml", "application/xml")).toBe("text/plain")
    expect(askAIFileTypeFor("logo.svg", "image/svg+xml")).toBeNull()
  })

  it("takes no page or script a computer runs when it is opened", () => {
    for (const [name, type] of [
      ["page.html", "text/html"],
      ["PAGE.HTM", ""],
      ["pasted", "text/html"],
      ["pasted", "application/xhtml+xml"],
      ["run.bat", ""],
      ["run.ps1", ""],
      ["run.vbs", "text/vbscript"],
      ["run.sh", "application/x-sh"],
      ["run.bash", ""],
      ["run.zsh", ""],
    ])
      expect(askAIFileTypeFor(name!, type!)).toBeNull()
    // Images, PDFs, tables, text and office documents are still taken.
    expect(askAIFileTypeFor("chart.png", "image/png")).toBe("image/png")
    expect(askAIFileTypeFor("statement.pdf", "")).toBe("application/pdf")
    expect(askAIFileTypeFor("trades.csv", "")).toBe("text/csv")
    expect(askAIFileTypeFor("notes.txt", "")).toBe("text/plain")
    expect(askAIFileTypeFor("report.docx", "")).toBe("application/vnd.openxmlformats-officedocument.wordprocessingml.document")
  })

  it("never lists a type a browser runs, so the server refuses one and the sweep deletes it", () => {
    for (const type of ACTIVE_TYPES) expect(isAskAIFileType(type)).toBe(false)
    expect(isAskAIFileType("text/html; charset=utf-8")).toBe(false)
    for (const row of ASK_AI_FILE_TYPES) expect(ACTIVE_TYPES).not.toContain(row.mime)
  })

  it("refuses an upload stored as HTML, XML or SVG (sent around the app) and sweeps it; keeps the plain-text copy", async () => {
    const t = convexTest(schema, modules)
    registerAgent(t)
    registerRateLimiter(t)
    const guest = t.withIdentity({ subject: "ask-guest:active-types" })
    const { threadId } = await guest.mutation(api.askAI.create, {})
    // convex-test keeps no upload type, so the test writes it onto the storage row as the deployment would.
    const store = (type: string, body: string) =>
      t.run(async (ctx) => {
        const id = await ctx.storage.store(new Blob([body], { type }))
        await (ctx.db as unknown as { patch: (id: string, value: object) => Promise<void> }).patch(id, { contentType: type })
        return id
      })
    const page = "<html><script>alert(document.domain)</script></html>"
    const active = [await store("text/html", page), await store("image/svg+xml", "<svg onload=alert(1)>"), await store("text/xml", "<x/>")]
    for (const [index, id] of active.entries())
      await expect(
        guest.mutation(api.askAI.enqueueTurn, { threadId, prompt: "Read this", clientRequestId: `active-${index}`, imageStorageIds: [id] }),
      ).rejects.toMatchObject({ data: { code: "ASK_AI_ATTACHMENT_REFUSED" } })
    const plain = await store("text/plain", page)
    await guest.mutation(api.askAI.enqueueTurn, { threadId, prompt: "Read this", clientRequestId: "plain", imageStorageIds: [plain], imageNames: ["page.html"] })
    expect(await t.mutation(internal.askAI.sweepStrayUploads, {})).toEqual({ scanned: 4, deleted: 3 })
    const shown = await guest.query(api.askAI.messageImages, { threadId })
    expect(shown[0]!.images.map((file) => [file.contentType, file.name])).toEqual([["text/plain", "page.html"]])
  })
})

describe("files reach OpenAI as images or input_file", () => {
  it("sends images as input_image and every other type as input_file with its file_url", async () => {
    const files = [
      { url: "https://deploy.test/api/storage/a", contentType: "image/png" },
      { url: "https://deploy.test/api/storage/b", contentType: "application/pdf", name: "report.pdf" },
      {
        url: "https://deploy.test/api/storage/c",
        contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        name: "letter.docx",
      },
      { url: "https://deploy.test/api/storage/d", contentType: "text/markdown", name: "notes.md" },
      { url: "https://deploy.test/api/storage/e", contentType: "text/csv", name: "rates.csv" },
    ]
    const body = await requestBody(files)
    const content = body?.input?.find((item) => item.role === "user")?.content
    expect(content).toEqual([
      { type: "input_text", text: "Read these" },
      expect.objectContaining({ type: "input_image", image_url: "https://deploy.test/api/storage/a" }),
      { type: "input_file", file_url: "https://deploy.test/api/storage/b" },
      { type: "input_file", file_url: "https://deploy.test/api/storage/c" },
      { type: "input_file", file_url: "https://deploy.test/api/storage/d" },
      { type: "input_file", file_url: "https://deploy.test/api/storage/e" },
    ])
  })

  it("adds the file note only when a file that is not an image comes", () => {
    expect(attachmentNotes(undefined)).toEqual([])
    expect(attachmentNotes([{ url: "https://x.test/a", contentType: "image/png" }])).toEqual([IMAGE_NOTE])
    expect(attachmentNotes([{ url: "https://x.test/a", contentType: "application/pdf" }])).toEqual([FILE_NOTE])
    expect(
      attachmentNotes([
        { url: "https://x.test/a", contentType: "image/gif" },
        { url: "https://x.test/b", contentType: "text/csv" },
      ]),
    ).toEqual([IMAGE_NOTE, FILE_NOTE])
  })
})
