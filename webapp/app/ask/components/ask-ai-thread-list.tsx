"use client"

import { Archive, ArchiveRestore, CalendarClock, Check, Pencil, Plus, Search, X } from "lucide-react"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useEffect, useRef, useState } from "react"
import { AskAIBetaNote, saveAskAIQuota } from "./ask-ai-quota-card"
import { AskAIChatSearchDialog, AskAICheckinsDialog } from "./ask-ai-popups"
import { takeAskAIEarlyClick } from "./ask-ai-skeleton"
import { AskAIRail } from "./ask-ai-rail"

type AskAIThreadSummary = {
  threadId: string
  title: string
  updatedAt: number
}

// S42: sidebar rows: 18px icons, 36px rows, a 14px label, a rounded hover.
const NAV_ROW =
  "group/nav flex h-11 lg:h-9 min-w-0 items-center gap-3 rounded-lg px-2.5 text-left text-[14px] font-normal leading-5 text-foreground transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
const NAV_ICON = "size-[18px] shrink-0 text-foreground/70 transition-colors group-hover/nav:text-foreground"
const THREAD_ROW = "group flex min-h-11 lg:min-h-9 min-w-0 items-center rounded-lg transition-colors hover:bg-muted"
// Rename and archive show on hover only; hidden (not just transparent) on desktop so a title keeps its full width.
const THREAD_ACTION =
  "mr-1 inline-flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:text-foreground lg:hidden lg:size-7 lg:group-focus-within:inline-flex lg:group-hover:inline-flex"

export function AskAIThreadList({
  open,
  activeThreadId,
  threads,
  onClose,
  onOpen,
  onNewThread,
  onSelectThread,
  onRenameThread,
  archivedThreads,
  onArchiveThread,
  onUnarchiveThread,
  canLoadMore,
  onLoadMore,
  canLoadMoreArchived,
  onLoadMoreArchived,
  quota,
}: {
  open: boolean
  activeThreadId: string | null
  threads: AskAIThreadSummary[]
  onClose: () => void
  /** Opens the list from the rail of icons it leaves when closed (from 768px). */
  onOpen?: () => void
  onNewThread: () => void | Promise<void>
  onSelectThread: (threadId: string) => void
  onRenameThread: (threadId: string, title: string) => Promise<void>
  archivedThreads: AskAIThreadSummary[]
  onArchiveThread: (threadId: string) => Promise<void>
  onUnarchiveThread: (threadId: string) => Promise<void>
  canLoadMore: boolean
  onLoadMore: () => void
  canLoadMoreArchived: boolean
  onLoadMoreArchived: () => void
  quota?: { used: number; limit: number; resetsAt: number }
}) {
  const { t } = useTranslation()
  // Search and Check-ins open the header Search's pop-up (Josue, 16 Dec), not an inline box.
  const [searchOpen, setSearchOpen] = useState(false)
  const [checkinsOpen, setCheckinsOpen] = useState(false)
  // A click made on the loading view's row, before this list existed, opens its pop-up now.
  useEffect(() => {
    const early = takeAskAIEarlyClick()
    if (early === "search") setSearchOpen(true)
    if (early === "checkins") setCheckinsOpen(true)
  }, [])
  const shownThreads = threads
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [draftTitle, setDraftTitle] = useState("")
  const [showArchived, setShowArchived] = useState(false)
  // The right panel's usage card draws the last count this device saw until the live one arrives.
  useEffect(() => {
    if (quota) saveAskAIQuota(quota)
  }, [quota])
  const asideRef = useRef<HTMLElement>(null)
  // When closed, the drawer is only translated/collapsed offscreen but stays in the DOM, so
  // without `inert` its New Thread / rename / archive controls remain focusable and exposed to
  // assistive tech. Toggle it imperatively — React 18 has no typed `inert` prop.
  useEffect(() => {
    const node = asideRef.current
    if (!node) return
    if (open) node.removeAttribute("inert")
    else node.setAttribute("inert", "")
  }, [open])
  return (
    <>
      {open ? (
        <button
          type="button"
          aria-label="Close thread history"
          className="absolute inset-0 z-40 bg-black/20 lg:hidden"
          onClick={onClose}
        />
      ) : null}
      <AskAIChatSearchDialog
        open={searchOpen}
        onOpenChange={setSearchOpen}
        threads={threads}
        onSelectThread={onSelectThread}
      />
      <AskAICheckinsDialog open={checkinsOpen} onOpenChange={setCheckinsOpen} />
      {/* The list closed, its actions stay as icons (from 768px). Open, they are the list's own rows; under 1024 the list
          slides over the rail's room, which stays so the chat does not move under it. */}
      {open ? (
        <div aria-hidden className="hidden w-[52px] shrink-0 bg-muted/20 md:block lg:hidden" />
      ) : (
        <AskAIRail
          onOpen={onOpen}
          onNewChat={() => void onNewThread()}
          onSearch={() => setSearchOpen(true)}
          onCheckins={() => setCheckinsOpen(true)}
        />
      )}
      <aside
        ref={asideRef}
        aria-label="Ask AI thread history"
        className={`absolute bottom-0 left-0 top-0 z-50 flex w-[min(86vw,300px)] flex-col overflow-hidden max-lg:pb-[max(0.75rem,env(safe-area-inset-bottom))] border-r border-border/40 bg-background text-foreground transition-transform lg:static lg:z-auto lg:shrink-0 lg:border-r-0 lg:bg-muted/20 lg:transition-[width,padding] ${
          open ? "translate-x-0 p-3 lg:w-[260px]" : "-translate-x-full p-3 lg:w-0 lg:translate-x-0 lg:p-0"
        }`}
      >
        <div className="flex shrink-0 items-start gap-2">
          <nav className="flex min-w-0 flex-1 flex-col gap-0.5" aria-label={t("Ask AI")}>
            <button type="button" onClick={() => void onNewThread()} className={NAV_ROW}>
              {/* S41: a plain "+ New" row, no filled badge. */}
              <Plus className={NAV_ICON} aria-hidden />
              <span className="truncate">{t("New chat")}</span>
            </button>
            <button type="button" onClick={() => setSearchOpen(true)} className={NAV_ROW} data-testid="ask-ai-search-open">
              <Search className={NAV_ICON} aria-hidden />
              <span className="truncate">{t("Search")}</span>
            </button>
            <button type="button" onClick={() => setCheckinsOpen(true)} className={NAV_ROW} data-testid="ask-ai-checkins-open">
              <CalendarClock className={NAV_ICON} aria-hidden />
              <span className="truncate">{t("Check-ins")}</span>
            </button>
          </nav>
          <button
            type="button"
            aria-label="Close sidebar"
            onClick={onClose}
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground lg:hidden"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="mt-5 min-h-0 flex-1 overflow-y-auto">
          <p className="flex h-8 items-center px-2.5 text-[12px] font-medium leading-4 text-muted-foreground">{t("Recents")}</p>
          {shownThreads.length === 0 ? (
            <p className="px-2.5 py-2 text-[14px] leading-5 text-muted-foreground">{t("No threads yet")}</p>
          ) : (
            <div className="flex flex-col gap-px">
              {shownThreads.map((thread) =>
                renamingId === thread.threadId ? (
                  <form
                    key={thread.threadId}
                    className="flex h-11 lg:h-9 items-center gap-1"
                    onSubmit={(event) => {
                      event.preventDefault()
                      void onRenameThread(thread.threadId, draftTitle).then(() => setRenamingId(null))
                    }}
                  >
                    <input
                      autoFocus
                      aria-label={`Rename ${thread.title}`}
                      value={draftTitle}
                      maxLength={80}
                      onChange={(event) => setDraftTitle(event.target.value)}
                      className="h-11 lg:h-9 min-w-0 flex-1 rounded-lg border border-border bg-background px-2.5 text-[14px] outline-none focus:ring-2 focus:ring-ring"
                    />
                    <button
                      type="submit"
                      aria-label="Save thread name"
                      className="inline-flex size-11 items-center justify-center lg:size-7"
                    >
                      <Check className="size-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label="Cancel thread rename"
                      onClick={() => setRenamingId(null)}
                      className="inline-flex size-11 items-center justify-center lg:size-7"
                    >
                      <X className="size-3.5" />
                    </button>
                  </form>
                ) : (
                  <div
                    key={thread.threadId}
                    className={`${THREAD_ROW} ${activeThreadId === thread.threadId ? "bg-muted" : ""}`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectThread(thread.threadId)
                        // Only collapse the sidebar on mobile, where it's an overlay; on desktop it
                        // is a static column and should stay open when switching threads.
                        if (typeof window !== "undefined" && window.matchMedia("(max-width: 1023px)").matches) onClose()
                      }}
                      title={thread.title}
                      className="min-h-11 lg:min-h-9 min-w-0 flex-1 px-2.5 py-2 text-left text-[14px] leading-5 [overflow-wrap:anywhere]"
                    >
                      {thread.title}
                    </button>
                    <button
                      type="button"
                      aria-label={`Rename ${thread.title}`}
                      onClick={() => {
                        setDraftTitle(thread.title)
                        setRenamingId(thread.threadId)
                      }}
                      className={THREAD_ACTION}
                    >
                      <Pencil className="size-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Archive ${thread.title}`}
                      onClick={() => void onArchiveThread(thread.threadId)}
                      className={THREAD_ACTION}
                    >
                      <Archive className="size-3.5" />
                    </button>
                  </div>
                ),
              )}
            </div>
          )}
          {canLoadMore ? (
            <button
              type="button"
              onClick={onLoadMore}
              className="mt-1 flex h-8 items-center px-2.5 text-[13px] text-muted-foreground hover:text-foreground"
            >
              {t("Load older threads")}
            </button>
          ) : null}
          {archivedThreads.length > 0 ? (
            <div className="mt-4 border-t border-border/50 pt-2">
              <button
                type="button"
                aria-expanded={showArchived}
                onClick={() => setShowArchived((current) => !current)}
                className="flex h-8 items-center px-2.5 text-[12px] font-medium leading-4 text-muted-foreground hover:text-foreground"
              >
                {t("Archived ({count})").replace("{count}", String(archivedThreads.length))}
              </button>
              {showArchived ? (
                <div className="flex flex-col gap-px">
                  {archivedThreads.map((thread) => (
                    <div
                      key={thread.threadId}
                      className={THREAD_ROW}
                    >
                      <span className="min-w-0 flex-1 px-2.5 py-2 text-[14px] leading-5 text-muted-foreground [overflow-wrap:anywhere]">
                        {thread.title}
                      </span>
                      <button
                        type="button"
                        aria-label={`Restore ${thread.title}`}
                        onClick={() => void onUnarchiveThread(thread.threadId)}
                        className="mr-1 inline-flex size-11 items-center justify-center rounded-md text-muted-foreground hover:text-foreground lg:size-7"
                      >
                        <ArchiveRestore className="size-3.5" />
                      </button>
                    </div>
                  ))}
                  {canLoadMoreArchived ? (
                    <button
                      type="button"
                      onClick={onLoadMoreArchived}
                      className="px-2.5 py-1 text-left text-xs text-muted-foreground hover:text-foreground"
                    >
                      {t("Load older archived threads")}
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
        <AskAIBetaNote />
      </aside>
    </>
  )
}
