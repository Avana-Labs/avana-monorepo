"use client"

import { useEffect, useState, type ReactNode } from "react"
import { canFocusTypingOnOpen } from "@/app/lib/ui/typing-focus"
import { CalendarClock, MessageSquare, Plus, Search } from "lucide-react"
import { api } from "@/convex/_generated/api"
import { SEARCH_MODAL_CLASS } from "@/app/components/search-modal-class"
import { useMutation, useQuery } from "convex/react"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useSiweAuth } from "@/app/lib/siwe/use-siwe-auth"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { composeAskAI } from "./ask-ai-side-panel"
import { formatDate } from "@/app/lib/format"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import { updateSandboxCheckin, useSandboxCheckinList } from "../ask-ai-sandbox-checkins"

type ThreadSummary = { threadId: string; title: string; updatedAt: number }

const ROW =
  "group flex w-full min-h-11 items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors hover:bg-hover focus-visible:bg-hover focus-visible:outline-none"

/** The header Search pop-up's shell (search-command.tsx): same modal, same input row, a scrolling list under it. */
function PopupShell({
  open,
  onOpenChange,
  title,
  query,
  onQuery,
  placeholder,
  footer,
  children,
  testId,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  query: string
  onQuery: (value: string) => void
  placeholder: string
  footer?: ReactNode
  children: ReactNode
  testId: string
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={SEARCH_MODAL_CLASS} data-testid={testId}>
        <DialogTitle className="sr-only">{title}</DialogTitle>
        <DialogDescription className="sr-only">{placeholder}</DialogDescription>
        <div className="flex items-center gap-3 border-b border-border px-4 py-3">
          <Search className="h-[18px] w-[18px] shrink-0 text-muted-foreground" />
          <input
            autoFocus={canFocusTypingOnOpen()}
            value={query}
            onChange={(event) => onQuery(event.target.value)}
            placeholder={placeholder}
            aria-label={title}
            className="h-8 min-w-0 flex-1 bg-transparent text-[16px] font-normal text-foreground outline-none placeholder:text-muted-foreground"
          />
        </div>
        <div className="max-h-[430px] min-h-[300px] overflow-y-auto px-2 py-2.5 max-md:min-h-0 max-md:max-h-none max-md:flex-1">{children}</div>
        {footer ? <div className="border-t border-border px-3 py-2.5">{footer}</div> : null}
      </DialogContent>
    </Dialog>
  )
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="px-5 py-12 text-center text-[14px] text-muted-foreground">{children}</p>
}

function Heading({ children }: { children: ReactNode }) {
  return <div className="px-3 pb-1.5 pt-2 text-[13px] font-medium text-muted-foreground">{children}</div>
}

/** Search: the user's chats by title, and (once the backend has `searchThreads`) by the questions asked in them. */
export function AskAIChatSearchDialog({
  open,
  onOpenChange,
  threads,
  onSelectThread,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  threads: ThreadSummary[]
  onSelectThread: (threadId: string) => void
}) {
  const { t } = useTranslation()
  const [query, setQuery] = useState("")
  const [debounced, setDebounced] = useState("")
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query.trim()), 200)
    return () => clearTimeout(timer)
  }, [query])
  useEffect(() => {
    if (!open) setQuery("")
  }, [open])
  const contentHits = useQuery(api.askAI.searchThreads, open && debounced ? { query: debounced } : "skip") ?? []
  const needle = query.trim().toLowerCase()
  const byId = new Map(threads.map((thread) => [thread.threadId, thread]))
  const rows: { thread: ThreadSummary; snippet?: string }[] = []
  const seen = new Set<string>()
  for (const thread of needle ? threads.filter((row) => row.title.toLowerCase().includes(needle)) : threads.slice(0, 12)) {
    seen.add(thread.threadId)
    rows.push({ thread })
  }
  if (needle)
    for (const hit of contentHits) {
      const thread = byId.get(hit.threadId)
      if (!thread || seen.has(hit.threadId)) continue
      seen.add(hit.threadId)
      rows.push({ thread, snippet: hit.snippet })
    }
  const pick = (threadId: string) => {
    onSelectThread(threadId)
    onOpenChange(false)
  }
  return (
    <PopupShell
      open={open}
      onOpenChange={onOpenChange}
      title={t("Search chats")}
      placeholder={t("Search chats")}
      query={query}
      onQuery={setQuery}
      testId="ask-ai-search-dialog"
    >
      {rows.length === 0 ? (
        <Empty>{needle ? t("No results found") : t("No chats yet")}</Empty>
      ) : (
        <>
          <Heading>{needle ? t("Results") : t("Recent chats")}</Heading>
          {rows.map(({ thread, snippet }) => (
            <button key={thread.threadId} type="button" className={ROW} onClick={() => pick(thread.threadId)} data-testid="ask-ai-search-result">
              <MessageSquare className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block text-[14px] text-foreground [overflow-wrap:anywhere]">{thread.title || t("New chat")}</span>
                {snippet ? <span className="block truncate text-[12px] text-muted-foreground">{snippet}</span> : null}
              </span>
              <span className="shrink-0 text-[12px] text-muted-foreground">
                {formatDate(new Date(thread.updatedAt), { month: "short", day: "numeric" })}
              </span>
            </button>
          ))}
        </>
      )}
    </PopupShell>
  )
}

/** Check-ins: the wallet's watches (askAICheckins), searchable, each paused, resumed or deleted here; new ones start in the chat. */
export function AskAICheckinsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation()
  const sandbox = useIsSandbox()
  const { isSignedIn: signedIn } = useSiweAuth()
  // The Sandbox needs no sign-in: its tab keeps its own check-ins (ask-ai-sandbox-checkins.ts).
  const isSignedIn = sandbox || signedIn
  const [query, setQuery] = useState("")
  useEffect(() => {
    if (!open) setQuery("")
  }, [open])
  // On a chain, Ask AI's own client (its Convex provider), where Ask AI writes them; in the Sandbox, the tab's engine.
  const walletCheckins = useQuery(api.askAICheckins.mine, open && !sandbox ? {} : "skip") ?? []
  const sandboxCheckins = useSandboxCheckinList(open && sandbox)
  const checkins: Array<{ id: string; description: string; paused: boolean }> = sandbox ? sandboxCheckins : walletCheckins
  const updateCheckin = useMutation(api.askAICheckins.update)
  const needle = query.trim().toLowerCase()
  const shown = needle ? checkins.filter((row) => row.description.toLowerCase().includes(needle)) : checkins
  const update = (id: string, change: "pause" | "resume" | "delete") =>
    void (sandbox
      ? updateSandboxCheckin(id, change)
      : updateCheckin({ id: id as (typeof walletCheckins)[number]["id"], change })
    ).catch(() => undefined)
  const startNew = () => {
    composeAskAI("Tell me when ")
    onOpenChange(false)
  }
  return (
    <PopupShell
      open={open}
      onOpenChange={onOpenChange}
      title={t("Check-ins")}
      placeholder={t("Search check-ins")}
      query={query}
      onQuery={setQuery}
      testId="ask-ai-checkins-dialog"
      footer={
        <button
          type="button"
          onClick={startNew}
          disabled={!isSignedIn}
          className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-lg bg-brand text-[14px] font-medium text-white transition hover:bg-brand/90 disabled:opacity-50"
          data-testid="ask-ai-checkin-new"
        >
          <Plus className="size-4" aria-hidden />
          {isSignedIn ? t("New check-in") : t("Sign in first")}
        </button>
      }
    >
      {shown.length === 0 ? (
        <Empty>
          {!isSignedIn
            ? t("Sign in to see your check-ins.")
            : needle
              ? t("No results found")
              : t("No check-ins yet. Ask AI watches a price, rate or health factor and alerts you.")}
        </Empty>
      ) : (
        <>
          <Heading>{t("Your check-ins")}</Heading>
          {shown.map((checkin) => (
            <div key={checkin.id} className={ROW} data-testid="ask-ai-checkin-row">
              <CalendarClock className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0 flex-1 truncate text-[14px] text-foreground">
                {checkin.description}
                {checkin.paused ? <span className="text-muted-foreground"> · {t("Paused")}</span> : null}
              </span>
              <button
                type="button"
                className="rounded-md px-2 py-1 text-[12px] text-muted-foreground hover:bg-muted hover:text-foreground"
                onClick={() => update(checkin.id, checkin.paused ? "resume" : "pause")}
              >
                {checkin.paused ? t("Resume") : t("Pause")}
              </button>
              <button
                type="button"
                className="rounded-md px-2 py-1 text-[12px] text-muted-foreground hover:bg-muted hover:text-foreground"
                onClick={() => update(checkin.id, "delete")}
              >
                {t("Delete")}
              </button>
            </div>
          ))}
        </>
      )}
    </PopupShell>
  )
}
