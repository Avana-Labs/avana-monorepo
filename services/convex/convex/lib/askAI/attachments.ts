// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { isAskAIImageType } from "./config"

/** A file a question carries, as the model gets it: its storage URL and the type it was stored under. */
export type AskAITurnAttachment = { url: string; contentType: string; name?: string }

/**
 * The parts the model reads for a question's files: an image as an image, every other allowed file (PDF, documents,
 * spreadsheets, text and code) as a file part with its type. With `keepAttachmentUrls` the OpenAI provider sends each
 * file as an `input_file` with its `file_url`, so OpenAI fetches it and the action never holds its bytes.
 */
export function attachmentParts(attachments: readonly AskAITurnAttachment[]) {
  return attachments.map((file) =>
    isAskAIImageType(file.contentType)
      ? ({ type: "image" as const, image: new URL(file.url), mediaType: file.contentType })
      : ({
          type: "file" as const,
          data: new URL(file.url),
          mediaType: file.contentType,
          ...(file.name ? { filename: file.name } : {}),
        }),
  )
}

/**
 * The AI SDK's download step for a prompt's URLs, set to download nothing. Left as it is, the SDK fetches every URL
 * the model does not list as its own (OpenAI's Responses model lists only images and PDFs), and the provider then
 * refuses the bytes of any other type: a Word file or a CSV failed. Kept as URLs, every type goes to OpenAI as
 * `input_file` with `file_url`, and a 50 MB file never sits in the action's memory.
 */
export async function keepAttachmentUrls(requests: ReadonlyArray<{ url: URL }>) {
  return requests.map(() => null)
}
