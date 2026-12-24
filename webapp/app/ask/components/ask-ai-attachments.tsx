"use client"

import { useMutation } from "convex/react"
import { FileText, Plus, X } from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"
import { cn } from "@/lib/utils"
import { api } from "@/convex/_generated/api"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { ASK_AI_FILE_TYPES, ASK_AI_IMAGE_LIMITS, askAIFileTypeFor } from "@/convex/lib/askAI/config"

/**
 * What the picker offers: every type and extension Ask AI takes (one list with the server, lib/askAI/config.ts
 * ASK_AI_FILE_TYPES): images, PDFs, documents, spreadsheets, text and code.
 */
export const ASK_AI_FILE_ACCEPT = [...new Set(ASK_AI_FILE_TYPES.flatMap((row) => [row.mime, ...row.extensions]))].join(",")
/** Longer sides are scaled down to this before upload: plenty for a model to read a chart or a screenshot. */
export const ASK_AI_IMAGE_MAX_SIDE = 1600
/** An image this heavy is re-encoded even when it is small enough on screen. */
const REENCODE_BYTES = 1.5 * 1024 * 1024
const ENCODE_QUALITY = 0.85

/** The words shown for each problem: plain, and translated (all 13 locales). The server refuses with the same words. */
export const ASK_AI_IMAGE_ERRORS = {
  type: "File type not supported",
  // OpenAI's limits (Josue, 23 Dec 2026): 50 MB a file, and 50 MB for all of one message's files.
  size: "Files up to 50 MB each",
  total: "Up to 50 MB of files per message",
  upload: "Upload failed. Remove it and try again.",
  // The backend's words when the whole service is busy (askAI.generateImageUploadUrl), for when its error carries none.
  busy: "Ask AI is handling a lot of requests right now. Please wait a moment and try again.",
} as const

export type AskAIImageDraft = {
  id: string
  /** A local object URL for the thumbnail or the file's link (and, once sent, for the message this session). */
  previewUrl: string
  /** "file" for anything that is not an image (a PDF, a document, text…): shown as a chip with its name. */
  kind: "image" | "file"
  /** The picked file's name. */
  name: string
  /** The type it is uploaded and stored under (ASK_AI_FILE_TYPES). */
  contentType: string
  /** Bytes it will weigh once uploaded: an image's after it is scaled down. */
  size: number
  status: "preparing" | "uploading" | "ready" | "failed"
  /** Upload progress, 0 to 1. */
  progress: number
  storageId?: string
}

/** An uploaded file as it goes with a message; a file that is not an image also carries its name and type. */
export type AskAISentImage = { storageId: string; previewUrl: string; name?: string; contentType?: string }

/**
 * The upload-URL mutation's own words when it refuses for a limit (askAI.generateImageUploadUrl, ASK_AI_RATE_LIMITED):
 * kept for a server-side limit, though uploads have none today (no count or size limit). Shown through t(), so a translated message shows translated.
 */
function rateLimitMessage(error: unknown): string | null {
  const data = error && typeof error === "object" ? (error as { data?: unknown }).data : undefined
  if (!data || typeof data !== "object") return null
  const { code, message } = data as { code?: unknown; message?: unknown }
  if (code !== "ASK_AI_RATE_LIMITED") return null
  return typeof message === "string" && message.trim() ? message : ASK_AI_IMAGE_ERRORS.busy
}

/** The type Ask AI stores a picked file under, or null when it does not take it (matched by extension too). */
export function askAIUploadType(file: Pick<File, "name" | "type">): string | null {
  return askAIFileTypeFor(file.name, file.type)
}

/** The files in a paste or a drop (any type: one Ask AI does not take is refused with a note). */
export function imageFilesFrom(data: DataTransfer | null): File[] {
  if (!data) return []
  return Array.from(data.files ?? [])
}

function loadImage(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error("image decode failed"))
    }
    img.src = url
  })
}

function canvasBlob(canvas: HTMLCanvasElement, type: string): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, ENCODE_QUALITY))
}

/** The longer side scaled to `maxSide` at most, keeping the shape. */
export function fitWithin(width: number, height: number, maxSide = ASK_AI_IMAGE_MAX_SIDE) {
  const scale = Math.min(1, maxSide / Math.max(1, width, height))
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)), scale }
}

/**
 * Scales a large image down to 1600 px on its longer side and re-encodes it as WebP (JPEG where the browser cannot
 * write WebP) at 0.85. A GIF is sent as it is, so it keeps its frames. A small light image is sent untouched.
 */
export async function prepareAskAIImage(file: Blob): Promise<Blob> {
  if (file.type === "image/gif") return file
  const img = await loadImage(file)
  const size = fitWithin(img.naturalWidth, img.naturalHeight)
  if (size.scale === 1 && file.size <= REENCODE_BYTES) return file
  const canvas = document.createElement("canvas")
  canvas.width = size.width
  canvas.height = size.height
  const ctx = canvas.getContext("2d")
  if (!ctx) return file
  ctx.drawImage(img, 0, 0, size.width, size.height)
  let out = await canvasBlob(canvas, "image/webp")
  if (!out || out.type !== "image/webp") {
    // JPEG has no transparency: paint a white page under the image first.
    ctx.globalCompositeOperation = "destination-over"
    ctx.fillStyle = "#fff"
    ctx.fillRect(0, 0, size.width, size.height)
    out = await canvasBlob(canvas, "image/jpeg")
  }
  if (!out) return file
  // Re-encoding a small image can make it heavier: keep the original then.
  return size.scale === 1 && out.size >= file.size ? file : out
}

/** POSTs the file to a Convex upload URL under `contentType` (its blob's own by default), reporting progress; resolves with its storage id. */
export function uploadAskAIImage(
  url: string,
  blob: Blob,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
  contentType = blob.type,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open("POST", url)
    xhr.setRequestHeader("Content-Type", contentType || "application/octet-stream")
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress(event.loaded / event.total)
    }
    xhr.onload = () => {
      try {
        const storageId = (JSON.parse(xhr.responseText) as { storageId?: unknown }).storageId
        if (xhr.status >= 200 && xhr.status < 300 && typeof storageId === "string") resolve(storageId)
        else reject(new Error(`upload failed (${xhr.status})`))
      } catch {
        reject(new Error("upload failed"))
      }
    }
    xhr.onerror = () => reject(new Error("upload failed"))
    xhr.onabort = () => reject(new DOMException("aborted", "AbortError"))
    signal?.addEventListener("abort", () => xhr.abort(), { once: true })
    xhr.send(blob)
  })
}

/**
 * The composer's files: each one is checked, scaled down (an image) and uploaded as soon as it is picked, pasted or
 * dropped, so Send only waits for what is still on its way. `error` holds the last problem's English key.
 */
export function useAskAIImageAttachments() {
  const generateUploadUrl = useMutation(api.askAI.generateImageUploadUrl)
  const [drafts, setDrafts] = useState<AskAIImageDraft[]>([])
  const [error, setError] = useState<string | null>(null)
  const draftsRef = useRef(drafts)
  draftsRef.current = drafts
  const aborts = useRef(new Map<string, AbortController>())

  const patch = useCallback((id: string, next: Partial<AskAIImageDraft>) => {
    setDrafts((current) => current.map((draft) => (draft.id === id ? { ...draft, ...next } : draft)))
  }, [])

  const upload = useCallback(
    async (id: string, file: File, kind: AskAIImageDraft["kind"], contentType: string) => {
      const controller = new AbortController()
      aborts.current.set(id, controller)
      try {
        // Only an image is scaled down; every other file goes as it is, under its listed type.
        const blob = kind === "image" ? await prepareAskAIImage(file) : file
        if (controller.signal.aborted) return
        const type = blob === file ? contentType : blob.type
        patch(id, { status: "uploading", size: blob.size, contentType: type })
        const url = await generateUploadUrl({})
        if (controller.signal.aborted) return
        const storageId = await uploadAskAIImage(url, blob, (progress) => patch(id, { progress }), controller.signal, type)
        patch(id, { status: "ready", progress: 1, storageId })
      } catch (failure) {
        if (controller.signal.aborted) return
        patch(id, { status: "failed" })
        setError(rateLimitMessage(failure) ?? ASK_AI_IMAGE_ERRORS.upload)
      } finally {
        aborts.current.delete(id)
      }
    },
    [generateUploadUrl, patch],
  )

  const add = useCallback(
    (files: readonly File[]) => {
      if (files.length === 0) return
      setError(null)
      // A file that is not an image goes as it is, so one that would take the message past 50 MB is refused here; an
      // image's weight is known once it is scaled down (`overTotal` below).
      let total = draftsRef.current.reduce((sum, draft) => sum + (draft.status === "failed" ? 0 : draft.size), 0)
      const fresh: Array<{ file: File; draft: AskAIImageDraft }> = []
      for (const file of files) {
        const contentType = askAIUploadType(file)
        if (!contentType) {
          setError(ASK_AI_IMAGE_ERRORS.type)
          continue
        }
        if (file.size > ASK_AI_IMAGE_LIMITS.maxBytes) {
          setError(ASK_AI_IMAGE_ERRORS.size)
          continue
        }
        const kind = contentType.startsWith("image/") ? "image" : "file"
        if (kind === "file" && total + file.size > ASK_AI_IMAGE_LIMITS.maxMessageBytes) {
          setError(ASK_AI_IMAGE_ERRORS.total)
          continue
        }
        total += file.size
        fresh.push({
          file,
          draft: {
            id: crypto.randomUUID(),
            previewUrl: URL.createObjectURL(file),
            kind,
            name: file.name,
            contentType,
            size: file.size,
            status: "preparing",
            progress: 0,
          },
        })
      }
      if (fresh.length === 0) return
      setDrafts((current) => [...current, ...fresh.map(({ draft }) => draft)])
      for (const { file, draft } of fresh) void upload(draft.id, file, draft.kind, draft.contentType)
    },
    [upload],
  )

  const remove = useCallback((id: string) => {
    aborts.current.get(id)?.abort()
    setError(null)
    setDrafts((current) => {
      const gone = current.find((draft) => draft.id === id)
      if (gone) URL.revokeObjectURL(gone.previewUrl)
      return current.filter((draft) => draft.id !== id)
    })
  }, [])

  /** Empties the tray after a send: the sent files' URLs now belong to the message, so they are not revoked. */
  const takeReady = useCallback((): AskAISentImage[] => {
    const sent = draftsRef.current.flatMap((draft): AskAISentImage[] =>
      draft.status === "ready" && draft.storageId
        ? [
            draft.kind === "file"
              ? { storageId: draft.storageId, previewUrl: draft.previewUrl, name: draft.name, contentType: draft.contentType }
              : { storageId: draft.storageId, previewUrl: draft.previewUrl },
          ]
        : [],
    )
    setDrafts([])
    setError(null)
    return sent
  }, [])

  // Leaving the page drops what was never sent.
  useEffect(
    () => () => {
      for (const controller of aborts.current.values()) controller.abort()
      for (const draft of draftsRef.current) URL.revokeObjectURL(draft.previewUrl)
    },
    [],
  )

  const busy = drafts.some((draft) => draft.status === "preparing" || draft.status === "uploading")
  // A message's files may weigh 50 MB together (OpenAI's limit): past it Send waits until one is taken out.
  const overTotal =
    drafts.reduce((sum, draft) => sum + (draft.status === "failed" ? 0 : draft.size), 0) > ASK_AI_IMAGE_LIMITS.maxMessageBytes
  const failed = drafts.some((draft) => draft.status === "failed") || overTotal
  return { drafts, error: error ?? (overTotal ? ASK_AI_IMAGE_ERRORS.total : null), add, remove, takeReady, busy, failed }
}

export type AskAIImageAttachments = ReturnType<typeof useAskAIImageAttachments>

/** The + at the composer's left, larger than the mic on its right (Josue, 24 Dec); it opens the file picker. */
export function AskAIAttachButton({ onFiles, disabled }: { onFiles: (files: File[]) => void; disabled?: boolean }) {
  const { t } = useTranslation()
  const inputRef = useRef<HTMLInputElement>(null)
  return (
    <>
      <button
        type="button"
        aria-label={t("Attach file")}
        title={t("Attach file")}
        data-testid="ask-ai-attach"
        disabled={disabled}
        onClick={() => inputRef.current?.click()}
        className="inline-flex size-9 shrink-0 items-center justify-center rounded-full text-foreground transition hover:bg-muted disabled:pointer-events-none disabled:opacity-40"
      >
        <Plus className="size-6" strokeWidth={1.5} aria-hidden />
      </button>
      <input
        ref={inputRef}
        type="file"
        accept={ASK_AI_FILE_ACCEPT}
        multiple
        hidden
        tabIndex={-1}
        data-testid="ask-ai-attach-input"
        onChange={(event) => {
          onFiles(Array.from(event.currentTarget.files ?? []))
          // The same file can be picked again after it is removed.
          event.currentTarget.value = ""
        }}
      />
    </>
  )
}

/**
 * The picked files over the text: a thumbnail for an image, a chip with its name for any other file, each with its
 * upload progress and a × to take it out.
 */
export function AskAIImageTray({ attachments }: { attachments: AskAIImageAttachments }) {
  const { t } = useTranslation()
  const { drafts, error, remove } = attachments
  if (drafts.length === 0 && !error) return null
  return (
    <div className="flex flex-col gap-1.5 px-1 pt-0.5" data-testid="ask-ai-image-tray">
      {drafts.length ? (
        <ul className="flex flex-wrap gap-2">
          {drafts.map((draft) => {
            const pending = draft.status === "preparing" || draft.status === "uploading"
            const percent = Math.round(draft.progress * 100)
            return (
              <li
                key={draft.id}
                className={cn(
                  // Thumbnails in a row over the text, as the Claude app's input shows them (Josue, 23 Dec F22).
                  "relative h-16 shrink-0 overflow-hidden rounded-xl border bg-muted",
                  draft.kind === "file" ? "flex w-44 items-center gap-2 pl-3 pr-7" : "w-24 md:w-28",
                  draft.status === "failed" ? "border-destructive" : "border-border/60",
                )}
                data-status={draft.status}
                data-kind={draft.kind}
              >
                {draft.kind === "file" ? (
                  <>
                    <FileText className={cn("size-5 shrink-0 text-muted-foreground", pending && "opacity-60")} aria-hidden />
                    <span className={cn("min-w-0 truncate text-xs leading-4 text-foreground", pending && "opacity-60")} title={draft.name}>
                      {draft.name}
                    </span>
                  </>
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element -- a local object URL: next/image cannot load it.
                  <img src={draft.previewUrl} alt="" className={cn("size-full object-cover", pending && "opacity-60")} />
                )}
                {pending ? (
                  <span
                    role="progressbar"
                    aria-label={draft.kind === "file" ? t("Uploading file") : t("Uploading image")}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={percent}
                    className="absolute inset-x-1.5 bottom-1.5 h-1 overflow-hidden rounded-full bg-background/70"
                  >
                    <span
                      className="block h-full rounded-full bg-brand transition-[width] duration-150"
                      style={{ width: `${Math.max(8, percent)}%` }}
                    />
                  </span>
                ) : null}
                <button
                  type="button"
                  aria-label={draft.kind === "file" ? t("Remove file") : t("Remove image")}
                  title={draft.kind === "file" ? t("Remove file") : t("Remove image")}
                  onClick={() => remove(draft.id)}
                  className="absolute right-1 top-1 inline-flex size-5 items-center justify-center rounded-full bg-foreground/75 text-background transition hover:bg-foreground"
                >
                  <X className="size-3" aria-hidden />
                </button>
              </li>
            )
          })}
        </ul>
      ) : null}
      {error ? (
        <p role="alert" className="text-xs leading-4 text-destructive">
          {t(error)}
        </p>
      ) : null}
    </div>
  )
}
