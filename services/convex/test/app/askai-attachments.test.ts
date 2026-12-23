// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
/** Ask AI's file list and how each file reaches OpenAI: the request body the provider builds, not a live call. */
import { createOpenAI } from "@ai-sdk/openai"
import { generateText } from "ai"
import { describe, expect, it } from "vitest"
import { attachmentParts, keepAttachmentUrls } from "../../convex/lib/askAI/attachments"
import { ASK_AI_FILE_TYPES, askAIFileTypeFor, isAskAIFileType } from "../../convex/lib/askAI/config"
import { attachmentNotes, FILE_NOTE, IMAGE_NOTE } from "../../convex/askAIAgent"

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
