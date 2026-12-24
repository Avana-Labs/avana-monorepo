"use client"

import { Check, CircleAlert } from "lucide-react"
import { useEffect, useRef, useState, type ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { canFocusTypingOnOpen } from "@/app/lib/ui/typing-focus"
import { formatDate } from "@/app/lib/format"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"
import type { AskAIShareLink } from "../ask-ai-chat-options-data"
import type { AskAIChatRef } from "./ask-ai-chat-menu"

/** The pop-up a chat's menu opened. */
export type AskAIChatDialog =
  | { kind: "share"; chat: AskAIChatRef }
  | { kind: "delete"; chat: AskAIChatRef }
  | { kind: "project"; chat: AskAIChatRef }

export type AskAIChatDialogActions = {
  shareOf: (threadId: string) => AskAIShareLink | undefined
  onShare: (threadId: string) => Promise<AskAIShareLink>
  onStopSharing: (threadId: string) => Promise<void>
  onCopy: (text: string, said: string) => void
  onDelete: (threadId: string) => Promise<void>
  onNewProject: (threadId: string, name: string) => Promise<void>
}

/** The address of a shared chat. */
export const askAIShareUrl = (token: string) => `${window.location.origin}/share/${token}`

const FIELD =
  "h-11 w-full min-w-0 rounded-lg border border-border bg-background px-3 text-[16px] text-foreground outline-none focus:ring-2 focus:ring-ring md:h-9 md:text-[14px]"
/** Buttons a thumb can hit in the phone's sheet. */
const BUTTON = "max-md:h-11"

/** Runs one action at a time and keeps whether it failed, so the pop-up can say so and stay open. */
function useRun() {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const run = async (action: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    setFailed(false)
    try {
      await action()
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  return { busy, failed, run }
}

function Failed({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="text-[13px] leading-5 text-danger">
      {children}
    </p>
  )
}

function Title({ title, children }: { title: string; children: ReactNode }) {
  return (
    <DialogHeader>
      <DialogTitle>{title}</DialogTitle>
      <DialogDescription className="text-[13px] leading-5">{children}</DialogDescription>
    </DialogHeader>
  )
}

function ShareBody({ chat, actions }: { chat: AskAIChatRef; actions: AskAIChatDialogActions }) {
  const { t } = useTranslation()
  const { busy, failed, run } = useRun()
  // The list of links is live, but a moment behind the press that made this one.
  const [made, setMade] = useState<AskAIShareLink | null>(null)
  const [stopped, setStopped] = useState<string | null>(null)
  const listed = actions.shareOf(chat.threadId)
  const newest = made && (!listed || made.sharedAt >= listed.sharedAt) ? made : listed
  const link = newest && newest.token !== stopped ? newest : null
  const url = link ? askAIShareUrl(link.token) : ""
  return (
    <>
      <Title title={t("Share chat")}>{t("Anyone with the link can read this chat up to now, amounts included.")}</Title>
      <p className="text-center text-[13px] leading-5 text-muted-foreground sm:text-left">
        {t("Your wallet address, files and cards are not shown. New messages stay out until you update the link.")}
      </p>
      {link ? (
        <>
          <div className="flex items-center gap-2">
            <input
              readOnly
              aria-label={t("Share link")}
              value={url}
              dir="ltr"
              onFocus={(event) => event.currentTarget.select()}
              className={cn(FIELD, "flex-1 truncate text-muted-foreground")}
              data-testid="ask-ai-share-url"
            />
            <Button className={cn(BUTTON, "shrink-0")} onClick={() => actions.onCopy(url, t("Link copied"))}>
              {t("Copy")}
            </Button>
          </div>
          <p className="text-[12px] leading-4 text-muted-foreground">
            {t("Shared {date}").replace("{date}", formatDate(new Date(link.sharedAt), { dateStyle: "medium", timeStyle: "short" }))}
          </p>
        </>
      ) : null}
      {failed ? <Failed>{t("That did not work. Try again.")}</Failed> : null}
      <DialogFooter className="gap-2">
        {link ? (
          <>
            <Button
              variant="secondary"
              className={BUTTON}
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await actions.onStopSharing(chat.threadId)
                  setStopped(link.token)
                })
              }
            >
              {t("Stop sharing")}
            </Button>
            <Button variant="secondary" className={BUTTON} disabled={busy} onClick={() => void run(async () => setMade(await actions.onShare(chat.threadId)))}>
              {t("Update link")}
            </Button>
          </>
        ) : (
          <Button className={BUTTON} disabled={busy} onClick={() => void run(async () => setMade(await actions.onShare(chat.threadId)))}>
            {t("Create link")}
          </Button>
        )}
      </DialogFooter>
    </>
  )
}

function DeleteBody({ chat, actions, onClose }: { chat: AskAIChatRef; actions: AskAIChatDialogActions; onClose: () => void }) {
  const { t } = useTranslation()
  const { busy, failed, run } = useRun()
  return (
    <>
      <Title title={t("Delete chat")}>{t("It leaves your chats, and its share link stops working. You can't undo this.")}</Title>
      <p className="truncate text-[14px] leading-5 text-foreground" title={chat.title}>
        {chat.title}
      </p>
      {failed ? <Failed>{t("That did not work. Try again.")}</Failed> : null}
      <DialogFooter className="gap-2">
        <Button variant="secondary" className={BUTTON} onClick={onClose}>
          {t("Cancel")}
        </Button>
        <Button
          variant="destructive"
          className={BUTTON}
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await actions.onDelete(chat.threadId)
              onClose()
            })
          }
        >
          {t("Delete")}
        </Button>
      </DialogFooter>
    </>
  )
}

function NewProjectBody({ chat, actions, onClose }: { chat: AskAIChatRef; actions: AskAIChatDialogActions; onClose: () => void }) {
  const { t } = useTranslation()
  const { busy, failed, run } = useRun()
  const [name, setName] = useState("")
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (!name.trim()) return
        void run(async () => {
          await actions.onNewProject(chat.threadId, name.trim())
          onClose()
        })
      }}
    >
      <Title title={t("New project")}>{t("The chat moves into it.")}</Title>
      <input
        autoFocus={canFocusTypingOnOpen()}
        aria-label={t("Project name")}
        placeholder={t("Project name")}
        value={name}
        maxLength={80}
        onChange={(event) => setName(event.target.value)}
        className={FIELD}
      />
      {failed ? <Failed>{t("That did not work. Try again.")}</Failed> : null}
      <DialogFooter className="gap-2">
        <Button type="button" variant="secondary" className={BUTTON} onClick={onClose}>
          {t("Cancel")}
        </Button>
        <Button type="submit" className={BUTTON} disabled={busy || !name.trim()}>
          {t("Save")}
        </Button>
      </DialogFooter>
    </form>
  )
}

/** The chat menus' pop-ups: one host for the list's menu and the open chat's. */
export function AskAIChatDialogs({
  dialog,
  onClose,
  actions,
}: {
  dialog: AskAIChatDialog | null
  onClose: () => void
  actions: AskAIChatDialogActions
}) {
  // Kept while the pop-up fades out, so it does not empty first.
  const lastRef = useRef(dialog)
  if (dialog) lastRef.current = dialog
  const shown = dialog ?? lastRef.current
  return (
    <Dialog
      open={dialog !== null}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <DialogContent className="w-[calc(100vw-24px)] max-w-[420px]" data-testid="ask-ai-chat-dialog">
        {shown?.kind === "share" ? <ShareBody key={shown.chat.threadId} chat={shown.chat} actions={actions} /> : null}
        {shown?.kind === "delete" ? <DeleteBody chat={shown.chat} actions={actions} onClose={onClose} /> : null}
        {shown?.kind === "project" ? <NewProjectBody chat={shown.chat} actions={actions} onClose={onClose} /> : null}
      </DialogContent>
    </Dialog>
  )
}

export type AskAIChatNotice = { text: string; tone?: "error" }
const NOTICE_MS = 5_000

/** The app's small notice (critical-moment-banner.tsx), for what a menu entry did; it goes by itself. */
export function AskAIChatToast({ notice, onDone }: { notice: AskAIChatNotice | null; onDone: () => void }) {
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(onDone, NOTICE_MS)
    return () => window.clearTimeout(timer)
  }, [notice, onDone])
  if (!notice) return null
  const Icon = notice.tone === "error" ? CircleAlert : Check
  return (
    <div
      role="status"
      data-testid="ask-ai-chat-toast"
      className="toast-in fixed inset-x-4 top-20 z-[60] flex items-center gap-3 rounded-radius-xl border border-border bg-background px-4 py-3 shadow-[0_24px_80px_rgba(15,23,42,0.22)] sm:inset-x-auto sm:right-6 sm:top-24 sm:w-[380px]"
    >
      <Icon
        aria-hidden
        className={cn("size-4 shrink-0", notice.tone === "error" ? "text-danger" : "text-emerald-500")}
        strokeWidth={notice.tone ? 2 : 2.75}
      />
      <p className="mb-0 min-w-0 flex-1 text-[14px] leading-5 text-foreground">{notice.text}</p>
    </div>
  )
}
