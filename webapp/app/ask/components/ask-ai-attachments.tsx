"use client"

import { useMutation } from "convex/react"
import { Plus, X } from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"
import { cn } from "@/lib/utils"
import { api } from "@/convex/_generated/api"
import { useTranslation } from "@/app/lib/i18n/use-translation"

/** What Ask AI reads: still images and GIFs. */
export const ASK_AI_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const
/** The largest upload the backend takes. */
/** Longer sides are scaled down to this before upload: plenty for a model to read a chart or a screenshot. */
export const ASK_AI_IMAGE_MAX_SIDE = 1600
/** An image this heavy is re-encoded even when it is small enough on screen. */
const REENCODE_BYTES = 1.5 * 1024 * 1024
const ENCODE_QUALITY = 0.85

/** The words shown for each problem: plain, and translated (all 13 locales). */
export const ASK_AI_IMAGE_ERRORS = {
  type: "Only PNG, JPEG, WebP or GIF images",
  upload: "Upload failed. Remove it and try again.",
  // The backend's words when the whole service is busy (askAI.generateImageUploadUrl), for when its error carries none.
  busy: "Ask AI is handling a lot of requests right now. Please wait a moment and try again.",
} as const

export type AskAIImageDraft = {
  id: string
  /** A local object URL for the thumbnail (and, once sent, for the message bubble this session). */
  previewUrl: string
  status: "preparing" | "uploading" | "ready" | "failed"
  /** Upload progress, 0 to 1. */
  progress: number
  storageId?: string
}

/** An uploaded image as it goes with a message. */
export type AskAISentImage = { storageId: string; previewUrl: string }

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

export function isAskAIImageType(type: string): boolean {
  return (ASK_AI_IMAGE_TYPES as readonly string[]).includes(type)
}

/** The image files in a paste or a drop. */
export function imageFilesFrom(data: DataTransfer | null): File[] {
  if (!data) return []
  return Array.from(data.files ?? []).filter((file) => file.type.startsWith("image/"))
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

/** POSTs the image to a Convex upload URL, reporting progress; resolves with its storage id. */
export function uploadAskAIImage(
  url: string,
  blob: Blob,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open("POST", url)
    xhr.setRequestHeader("Content-Type", blob.type || "application/octet-stream")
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
 * The composer's images: each one is checked, scaled down and uploaded as soon as it is picked, pasted or dropped, so
 * Send only waits for what is still on its way. `error` holds the last problem's English key.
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
    async (id: string, file: File) => {
      const controller = new AbortController()
      aborts.current.set(id, controller)
      try {
        const blob = await prepareAskAIImage(file)
        if (controller.signal.aborted) return
        patch(id, { status: "uploading" })
        const url = await generateUploadUrl({})
        if (controller.signal.aborted) return
        const storageId = await uploadAskAIImage(url, blob, (progress) => patch(id, { progress }), controller.signal)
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
      const valid = files.filter((file) => isAskAIImageType(file.type))
      if (valid.length < files.length) setError(ASK_AI_IMAGE_ERRORS.type)
      if (valid.length === 0) return
      const fresh = valid.map((file) => ({
        file,
        draft: { id: crypto.randomUUID(), previewUrl: URL.createObjectURL(file), status: "preparing", progress: 0 } satisfies AskAIImageDraft,
      }))
      setDrafts((current) => [...current, ...fresh.map(({ draft }) => draft)])
      for (const { file, draft } of fresh) void upload(draft.id, file)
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

  /** Empties the tray after a send: the sent images' URLs now belong to the message, so they are not revoked. */
  const takeReady = useCallback((): AskAISentImage[] => {
    const sent = draftsRef.current.flatMap((draft) =>
      draft.status === "ready" && draft.storageId ? [{ storageId: draft.storageId, previewUrl: draft.previewUrl }] : [],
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
  const failed = drafts.some((draft) => draft.status === "failed")
  return { drafts, error, add, remove, takeReady, busy, failed }
}

export type AskAIImageAttachments = ReturnType<typeof useAskAIImageAttachments>

/** The + at the composer's left, styled as the mic on its right; it opens the image picker. */
export function AskAIAttachButton({ onFiles, disabled }: { onFiles: (files: File[]) => void; disabled?: boolean }) {
  const { t } = useTranslation()
  const inputRef = useRef<HTMLInputElement>(null)
  return (
    <>
      <button
        type="button"
        aria-label={t("Attach image")}
        title={t("Attach image")}
        data-testid="ask-ai-attach"
        disabled={disabled}
        onClick={() => inputRef.current?.click()}
        className="inline-flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
      >
        <Plus className="size-[18px]" aria-hidden />
      </button>
      <input
        ref={inputRef}
        type="file"
        accept={ASK_AI_IMAGE_TYPES.join(",")}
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

/** The picked images over the text: a thumbnail each, its upload progress, and a × to take it out. */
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
                  "relative size-14 shrink-0 overflow-hidden rounded-xl border bg-muted",
                  draft.status === "failed" ? "border-destructive" : "border-border/60",
                )}
                data-status={draft.status}
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- a local object URL: next/image cannot load it. */}
                <img src={draft.previewUrl} alt="" className={cn("size-full object-cover", pending && "opacity-60")} />
                {pending ? (
                  <span
                    role="progressbar"
                    aria-label={t("Uploading image")}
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
                  aria-label={t("Remove image")}
                  title={t("Remove image")}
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
