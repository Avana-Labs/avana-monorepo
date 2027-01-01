"use client"

import {
  ArchiveRestore,
  CalendarClock,
  Check,
  Folder,
  FolderOpen,
  FolderPlus,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from "react"
import { useMediaQuery } from "@/app/lib/use-media-query"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { AskAIBetaNote, saveAskAIQuota } from "./ask-ai-quota-card"
import { AskAIChatSearchDialog, AskAICheckinsDialog } from "./ask-ai-popups"
import { takeAskAIEarlyClick } from "./ask-ai-skeleton"
import { ASK_AI_CHAT_LIST_ID, AskAIRail } from "./ask-ai-rail"
import { AskAIChatMenu, type AskAIChatActions, type AskAIChatPlace } from "./ask-ai-chat-menu"

type AskAIThreadSummary = {
  threadId: string
  title: string
  updatedAt: number
  projectId?: string
}

const CHAT_DRAG_TYPE = "application/x-avana-chat"
const NEW_PROJECT_DROP = "new-project"
const RECENTS_DROP = "recents"

export type AskAIProjectSummary = { projectId: string; name: string }
export type AskAIProjectThread = AskAIThreadSummary
export type AskAIProjectChats = { threads: AskAIProjectThread[]; canLoadMore: boolean }

export type AskAIProjectListProps = {
  projects?: AskAIProjectSummary[]
  /** True while the projects are still being read: their group holds its place so Recents does not move. */
  projectsLoading?: boolean
  projectChats?: Record<string, AskAIProjectChats>
  expandedProjectIds?: string[]
  draftProjectId?: string | null
  onExpandProject?: (projectId: string, open: boolean) => void
  onLoadMoreProject?: (projectId: string) => void
  onCreateProject?: (name: string) => Promise<string>
  onRenameProject?: (projectId: string, name: string) => Promise<void>
  onDeleteProject?: (projectId: string) => Promise<void>
  onMoveThread?: (threadId: string, projectId: string | null) => Promise<void>
  onNewThreadInProject?: (projectId: string) => void
}

export type AskAIChatListProps = {
  chatActions?: AskAIChatActions
  pinnedThreads?: AskAIThreadSummary[]
}

export function recentThreads<T extends { projectId?: string }>(threads: readonly T[], projects: readonly AskAIProjectSummary[] | undefined) {
  if (!projects) return [...threads]
  const live = new Set(projects.map((project) => project.projectId))
  return threads.filter((thread) => !thread.projectId || !live.has(thread.projectId))
}

// Sidebar rows: 18px icons, 36px rows, a 14px label, a rounded hover.
const NAV_ROW =
  "group/nav flex h-11 lg:h-9 min-w-0 items-center gap-3 rounded-lg px-2.5 text-left text-[14px] font-normal leading-5 text-foreground transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
const NAV_ICON = "size-[18px] shrink-0 text-foreground/70 transition-colors group-hover/nav:text-foreground"
const THREAD_ROW = "group flex min-h-11 lg:min-h-9 min-w-0 items-center rounded-lg transition-colors hover:bg-muted"
const THREAD_ACTION =
  "mr-1 inline-flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:text-foreground lg:hidden lg:size-7 lg:group-focus-within:inline-flex lg:group-hover:inline-flex"

const ROW_MENU_TRIGGER = `${THREAD_ACTION} lg:data-[state=open]:inline-flex`
const ROW_MENU = "max-h-[min(70vh,420px)] min-w-[180px] max-w-[260px] overflow-y-auto"

const GROUP_LABEL = "flex h-8 items-center px-2.5 text-[12px] font-medium leading-4 text-muted-foreground"

/** A chat's own address: its row is a link to it, so it opens in a new tab too. */
export const askAIChatHref = (threadId: string) => `/ask?chat=${encodeURIComponent(threadId)}`

const CHAT_LINK = "[data-ask-chat-link]"
const CHAT_MENU = "[data-ask-chat-menu]"

/**
 * The chat rows are one stop for the Tab key, not two a chat: the arrow keys go from chat to chat (Home and End to the
 * ends), → to the chat's "…" and ← back. The stop is the open chat, else the last one focused, else the first.
 */
export function placeChatStop(list: HTMLElement, focused?: HTMLElement | null) {
  const links = Array.from(list.querySelectorAll<HTMLElement>(CHAT_LINK))
  const stop =
    (focused && links.includes(focused) ? focused : null) ??
    links.find((link) => link.hasAttribute("data-ask-chat-stop")) ??
    links.find((link) => link.getAttribute("aria-current") === "page") ??
    links[0]
  for (const link of links) {
    link.tabIndex = link === stop ? 0 : -1
    link.toggleAttribute("data-ask-chat-stop", link === stop)
  }
}

export function moveInChatList(event: KeyboardEvent<HTMLElement>) {
  const target = event.target as HTMLElement
  const list = event.currentTarget
  const links = Array.from(list.querySelectorAll<HTMLElement>(CHAT_LINK))
  if (target.matches(CHAT_MENU)) {
    if (event.key !== "ArrowLeft") return
    const link = target.closest("[data-testid='ask-ai-thread-row']")?.querySelector<HTMLElement>(CHAT_LINK)
    if (!link) return
    event.preventDefault()
    link.focus()
    return
  }
  const at = links.indexOf(target)
  if (at < 0) return
  const next =
    event.key === "ArrowDown" ? links[at + 1] : event.key === "ArrowUp" ? links[at - 1] : event.key === "Home" ? links[0] : event.key === "End" ? links.at(-1) : undefined
  if (event.key === "ArrowRight") {
    const menu = target.closest("[data-testid='ask-ai-thread-row']")?.querySelector<HTMLElement>(CHAT_MENU)
    if (!menu) return
    event.preventDefault()
    menu.focus()
    return
  }
  if (!next) return
  event.preventDefault()
  placeChatStop(list, next)
  next.focus()
}

/** A plain click opens the chat here; with a modifier key or the middle button the browser opens its link. */
const opensHere = (event: MouseEvent<HTMLElement>) => event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey
const NO_THREADS: AskAIThreadSummary[] = []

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
  projects,
  projectChats,
  expandedProjectIds,
  draftProjectId,
  onExpandProject,
  onLoadMoreProject,
  onCreateProject,
  projectsLoading,
  onRenameProject,
  onDeleteProject,
  onMoveThread,
  onNewThreadInProject,
  chatActions,
  pinnedThreads = NO_THREADS,
  loadingThreads = false,
}: {
  open: boolean
  activeThreadId: string | null
  threads: AskAIThreadSummary[]
  onClose: () => void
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
  /** The first page of chats is still on its way: grey rows, never "No threads yet". */
  loadingThreads?: boolean
} & AskAIProjectListProps &
  AskAIChatListProps) {
  const { t } = useTranslation()
  const [searchOpen, setSearchOpen] = useState(false)
  const [checkinsOpen, setCheckinsOpen] = useState(false)
  useEffect(() => {
    const early = takeAskAIEarlyClick()
    if (early === "search") setSearchOpen(true)
    if (early === "checkins") setCheckinsOpen(true)
  }, [])
  const shownThreads = useMemo(() => {
    const pinned = new Set(pinnedThreads.map((thread) => thread.threadId))
    return recentThreads(threads, projects).filter((thread) => !pinned.has(thread.threadId))
  }, [threads, projects, pinnedThreads])
  const searchableThreads = useMemo(() => {
    const listed = new Set(threads.map((thread) => thread.threadId))
    return [...threads, ...pinnedThreads.filter((thread) => !listed.has(thread.threadId))]
  }, [threads, pinnedThreads])
  const [renaming, setRenaming] = useState<string | null>(null)
  const [draftTitle, setDraftTitle] = useState("")
  const [showArchived, setShowArchived] = useState(false)
  const [projectForm, setProjectForm] = useState<{ projectId: string | null; moveThreadId?: string } | null>(null)
  const [projectName, setProjectName] = useState("")
  const [projectBusy, setProjectBusy] = useState(false)
  const [deletingProject, setDeletingProject] = useState<AskAIProjectSummary | null>(null)
  const keepFocusRef = useRef(false)
  const keepFocus = (event: Event) => {
    if (!keepFocusRef.current) return
    keepFocusRef.current = false
    event.preventDefault()
  }
  const projectsOn = Boolean(projects && onCreateProject)
  const dragOn = Boolean(projectsOn && onMoveThread)
  const [dragged, setDragged] = useState<{ threadId: string; projectId?: string } | null>(null)
  const [dropOn, setDropOn] = useState<string | null>(null)
  const endDrag = () => {
    setDragged(null)
    setDropOn(null)
  }
  const takesDrop = (target: string) =>
    Boolean(dragged) && (target === NEW_PROJECT_DROP || (target === RECENTS_DROP ? Boolean(dragged?.projectId) : dragged?.projectId !== target))
  const dropZone = (target: string) =>
    dragOn
      ? {
          onDragOver: (event: DragEvent<HTMLElement>) => {
            if (!takesDrop(target)) return
            event.preventDefault()
            event.dataTransfer.dropEffect = "move"
            if (dropOn !== target) setDropOn(target)
          },
          onDragLeave: (event: DragEvent<HTMLElement>) => {
            if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
            setDropOn((current) => (current === target ? null : current))
          },
          onDrop: (event: DragEvent<HTMLElement>) => {
            event.preventDefault()
            const moving = dragged
            const takes = takesDrop(target)
            endDrag()
            if (!moving || !takes || !onMoveThread) return
            if (target === NEW_PROJECT_DROP) return openProjectForm(null, "", moving.threadId)
            const projectId = target === RECENTS_DROP ? null : target
            void onMoveThread(moving.threadId, projectId).catch(() => {})
            if (projectId) onExpandProject?.(projectId, true)
          },
        }
      : {}
  const dropClass = (target: string) => (dropOn === target ? "bg-muted ring-1 ring-inset ring-ring" : "")
  const expanded = new Set(expandedProjectIds ?? [])
  const activeProjectId = threads.find((thread) => thread.threadId === activeThreadId)?.projectId
  const activeProjectListed = Boolean(activeProjectId && projects?.some((project) => project.projectId === activeProjectId))
  useEffect(() => {
    if (activeProjectId && activeProjectListed) onExpandProject?.(activeProjectId, true)
  }, [activeProjectId, activeProjectListed, onExpandProject])
  useEffect(() => {
    if (quota) saveAskAIQuota(quota)
  }, [quota])
  const asideRef = useRef<HTMLElement>(null)
  // When closed, the drawer is only translated/collapsed offscreen but stays in the DOM, so without `inert` its New Thread / rename / archive controls remain focusable and exposed to assistive tech.
  useEffect(() => {
    const node = asideRef.current
    if (!node) return
    if (open) node.removeAttribute("inert")
    else node.setAttribute("inert", "")
  }, [open])

  // Under 1024px the open list is a drawer over the chat: a dialog, which Escape closes before it would leave Ask AI.
  const phone = useMediaQuery("(max-width: 1023px)")
  const drawer = open && phone
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  useEffect(() => {
    if (!drawer) return
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const aside = asideRef.current
    if (aside && !aside.contains(document.activeElement)) aside.querySelector<HTMLElement>("button, a[href]")?.focus({ preventScroll: true })
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return
      const target = event.target as HTMLElement | null
      // A field being typed in keeps its own Escape (a rename is cancelled, not the list closed).
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return
      event.preventDefault()
      onCloseRef.current()
    }
    window.addEventListener("keydown", onKeyDown)
    return () => {
      window.removeEventListener("keydown", onKeyDown)
      if (opener?.isConnected && asideRef.current?.contains(document.activeElement)) opener.focus({ preventScroll: true })
    }
  }, [drawer])
  // The chat rows: one Tab stop among them, placed again as rows come and go.
  const listRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (listRef.current) placeChatStop(listRef.current)
  })
  // Archived opens far down the list: it comes into view, so the press visibly does something.
  const archivedRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (showArchived) archivedRef.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" })
  }, [showArchived])

  const closeOnPhone = () => {
    if (typeof window !== "undefined" && window.matchMedia?.("(max-width: 1023px)").matches) onClose()
  }
  const openProjectForm = (projectId: string | null, name = "", moveThreadId?: string) => {
    setProjectName(name)
    setProjectForm({ projectId, ...(moveThreadId ? { moveThreadId } : {}) })
  }
  const submitProjectForm = async () => {
    const name = projectName.trim()
    if (!projectForm || projectBusy || !name) return
    setProjectBusy(true)
    try {
      if (projectForm.projectId) {
        await onRenameProject?.(projectForm.projectId, name)
      } else {
        const projectId = await onCreateProject?.(name)
        if (projectId && projectForm.moveThreadId) await onMoveThread?.(projectForm.moveThreadId, projectId)
        if (projectId) onExpandProject?.(projectId, true)
      }
      setProjectForm(null)
    } catch {
      // The field stays with its name, so another try needs no retyping.
    } finally {
      setProjectBusy(false)
    }
  }
  const confirmDeleteProject = async () => {
    if (!deletingProject || projectBusy) return
    setProjectBusy(true)
    try {
      await onDeleteProject?.(deletingProject.projectId)
      setDeletingProject(null)
    } catch {
      // The pop-up stays open: nothing was deleted.
    } finally {
      setProjectBusy(false)
    }
  }

  const projectNameForm = (
    <form
      className="flex h-11 lg:h-9 items-center gap-1"
      data-testid="ask-ai-project-name-form"
      onSubmit={(event) => {
        event.preventDefault()
        void submitProjectForm()
      }}
    >
      <input
        autoFocus
        aria-label={t("Project name")}
        placeholder={t("Project name")}
        value={projectName}
        maxLength={80}
        onChange={(event) => setProjectName(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") setProjectForm(null)
        }}
        className="h-11 lg:h-9 min-w-0 flex-1 rounded-lg border border-border bg-background px-2.5 text-[14px] outline-none focus:ring-2 focus:ring-ring"
      />
      <button
        type="submit"
        aria-label={t("Save")}
        disabled={projectBusy || !projectName.trim()}
        className="inline-flex size-11 items-center justify-center disabled:opacity-50 lg:size-7"
      >
        <Check className="size-3.5" />
      </button>
      <button
        type="button"
        aria-label={t("Cancel")}
        onClick={() => setProjectForm(null)}
        className="inline-flex size-11 items-center justify-center lg:size-7"
      >
        <X className="size-3.5" />
      </button>
    </form>
  )

  const renameForm = (thread: AskAIThreadSummary) => (
    <form
      key={thread.threadId}
      className="flex h-11 lg:h-9 items-center gap-1"
      onSubmit={(event) => {
        event.preventDefault()
        void onRenameThread(thread.threadId, draftTitle).then(() => setRenaming(null))
      }}
    >
      <input
        autoFocus
        aria-label={`Rename ${thread.title}`}
        dir="auto"
        value={draftTitle}
        maxLength={80}
        onChange={(event) => setDraftTitle(event.target.value)}
        className="h-11 lg:h-9 min-w-0 flex-1 rounded-lg border border-border bg-background px-2.5 text-[14px] outline-none focus:ring-2 focus:ring-ring"
      />
      <button type="submit" aria-label="Save thread name" className="inline-flex size-11 items-center justify-center lg:size-7">
        <Check className="size-3.5" />
      </button>
      <button
        type="button"
        aria-label="Cancel thread rename"
        onClick={() => setRenaming(null)}
        className="inline-flex size-11 items-center justify-center lg:size-7"
      >
        <X className="size-3.5" />
      </button>
    </form>
  )
  // One "…" menu per chat, the same as the open chat's title has (ask-ai-chat-menu.tsx).
  const chatMenu = (thread: AskAIThreadSummary, rowKey: string, place: AskAIChatPlace) => (
    <AskAIChatMenu
      chat={thread}
      place={place}
      actions={chatActions}
      projects={projectsOn ? projects : undefined}
      onRename={() => {
        setDraftTitle(thread.title)
        setRenaming(rowKey)
      }}
      onArchive={() => void onArchiveThread(thread.threadId)}
      onMove={onMoveThread ? (projectId) => void onMoveThread(thread.threadId, projectId).catch(() => {}) : undefined}
      onNewProject={() => openProjectForm(null, "", thread.threadId)}
    >
      <button type="button" aria-label={t("Chat options")} title={t("Chat options")} className={ROW_MENU_TRIGGER} tabIndex={-1} data-ask-chat-menu="">
        <MoreHorizontal className="size-4" />
      </button>
    </AskAIChatMenu>
  )
  const renderThread = (thread: AskAIThreadSummary, group: string, place: AskAIChatPlace = "open"): ReactNode => {
    const rowKey = `${group}:${thread.threadId}`
    if (renaming === rowKey) return renameForm(thread)
    const canDrag = dragOn && place === "open"
    return (
      <div
        key={thread.threadId}
        data-testid="ask-ai-thread-row"
        draggable={canDrag}
        onDragStart={(event) => {
          if (!window.matchMedia?.("(min-width: 1024px)").matches) return event.preventDefault()
          event.dataTransfer.effectAllowed = "move"
          event.dataTransfer.setData(CHAT_DRAG_TYPE, thread.threadId)
          setDragged({ threadId: thread.threadId, ...(thread.projectId ? { projectId: thread.projectId } : {}) })
        }}
        onDragEnd={endDrag}
        className={`${THREAD_ROW} ${activeThreadId === thread.threadId ? "bg-muted" : ""} ${dragged?.threadId === thread.threadId ? "opacity-50" : ""}`}
      >
        <a
          href={askAIChatHref(thread.threadId)}
          onClick={(event) => {
            if (!opensHere(event)) return
            event.preventDefault()
            onSelectThread(thread.threadId)
            closeOnPhone()
          }}
          aria-current={activeThreadId === thread.threadId ? "page" : undefined}
          draggable={false}
          data-ask-chat-link=""
          title={thread.title}
          // An Arabic title reads right to left whatever the app's language, as the message text does.
          dir="auto"
          // One line, cut with "…": a long or renamed title never stacks (three lines); `title` shows it whole.
          className="block min-h-11 lg:min-h-9 min-w-0 flex-1 truncate px-2.5 py-2 text-left text-[14px] leading-5"
          data-testid="ask-ai-thread-title"
        >
          {thread.title}
        </a>
        {chatMenu(thread, rowKey, place)}
      </div>
    )
  }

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
        threads={searchableThreads}
        onSelectThread={onSelectThread}
      />
      <AskAICheckinsDialog open={checkinsOpen} onOpenChange={setCheckinsOpen} />
      {projectsOn ? (
        <Dialog
          open={deletingProject !== null}
          onOpenChange={(next) => {
            if (!next) setDeletingProject(null)
          }}
        >
          <DialogContent className="w-[calc(100vw-24px)] max-w-[380px]" data-testid="ask-ai-delete-project">
            <DialogHeader>
              <DialogTitle>{t("Delete project")}</DialogTitle>
              <DialogDescription>{t("Its chats stay and go back to Recents.")}</DialogDescription>
            </DialogHeader>
            <p className="truncate text-[14px] leading-5 text-foreground">{deletingProject?.name}</p>
            <DialogFooter className="gap-2">
              <Button variant="secondary" onClick={() => setDeletingProject(null)}>
                {t("Cancel")}
              </Button>
              <Button variant="destructive" disabled={projectBusy} onClick={() => void confirmDeleteProject()}>
                {t("Delete")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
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
        id={ASK_AI_CHAT_LIST_ID}
        aria-label="Ask AI thread history"
        role={drawer ? "dialog" : undefined}
        aria-modal={drawer ? true : undefined}
        className={`absolute bottom-0 left-0 top-0 z-50 flex w-[min(86vw,300px)] flex-col overflow-hidden max-lg:pb-[max(0.75rem,env(safe-area-inset-bottom))] border-r border-border/40 bg-background text-foreground transition-transform lg:static lg:z-auto lg:shrink-0 lg:border-r-0 lg:bg-muted/20 lg:transition-[width,padding] ${
          open ? "translate-x-0 p-3 lg:w-[260px]" : "-translate-x-full p-3 lg:w-0 lg:translate-x-0 lg:p-0"
        }`}
      >
        <div className="flex shrink-0 items-start gap-2">
          <nav className="flex min-w-0 flex-1 flex-col gap-0.5" aria-label={t("Ask AI")}>
            <button type="button" onClick={() => void onNewThread()} className={NAV_ROW}>
              {/* A plain "+ New" row, no filled badge. */}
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
            aria-expanded={open}
            aria-controls={ASK_AI_CHAT_LIST_ID}
            onClick={onClose}
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground lg:hidden"
          >
            <X className="size-4" />
          </button>
        </div>

        {/* Not anchored: a first pin adds its group on top, and the browser scrolled the list down past it. */}
        <div
          ref={listRef}
          className="mt-5 min-h-0 flex-1 overflow-y-auto [overflow-anchor:none]"
          onKeyDown={moveInChatList}
          onFocus={(event) => {
            if ((event.target as HTMLElement).matches(CHAT_LINK)) placeChatStop(event.currentTarget, event.target as HTMLElement)
          }}
        >
          {pinnedThreads.length > 0 ? (
            <div role="group" className="mb-4" aria-label={t("Pinned")} data-testid="ask-ai-pinned">
              <p className={GROUP_LABEL}>{t("Pinned")}</p>
              <div className="flex flex-col gap-px">{pinnedThreads.map((thread) => renderThread(thread, "pinned"))}</div>
            </div>
          ) : null}
          {/* Projects: a person's named groups of chats, above Recents. */}
          {projectsOn && projects ? (
            <div role="group" className="mb-4" aria-label={t("Projects")} data-testid="ask-ai-projects">
              <p className="flex h-8 items-center px-2.5 text-[12px] font-medium leading-4 text-muted-foreground">{t("Projects")}</p>
              <div className="flex flex-col gap-px">
                {projectForm && !projectForm.projectId ? (
                  projectNameForm
                ) : (
                  <button
                    type="button"
                    onClick={() => openProjectForm(null)}
                    className={`${NAV_ROW} ${dropClass(NEW_PROJECT_DROP)}`}
                    data-testid="ask-ai-new-project"
                    {...dropZone(NEW_PROJECT_DROP)}
                  >
                    <FolderPlus className={NAV_ICON} aria-hidden />
                    <span className="truncate">{t("New project")}</span>
                  </button>
                )}
                {projects.map((project) => {
                  const isOpen = expanded.has(project.projectId)
                  const entry = projectChats?.[project.projectId]
                  return (
                    <div
                      key={project.projectId}
                      className="flex flex-col gap-px"
                      data-testid="ask-ai-project"
                      {...dropZone(project.projectId)}
                    >
                      {projectForm?.projectId === project.projectId ? (
                        projectNameForm
                      ) : (
                        <div
                          className={`${THREAD_ROW} ${draftProjectId === project.projectId && !activeThreadId ? "bg-muted" : ""} ${dropClass(project.projectId)}`}
                        >
                          <button
                            type="button"
                            aria-expanded={isOpen}
                            title={project.name}
                            onClick={() => onExpandProject?.(project.projectId, !isOpen)}
                            className="group/nav flex min-h-11 lg:min-h-9 min-w-0 flex-1 items-center gap-3 px-2.5 py-2 text-left text-[14px] leading-5"
                          >
                            {isOpen ? (
                              <FolderOpen className={NAV_ICON} aria-hidden />
                            ) : (
                              <Folder className={NAV_ICON} aria-hidden />
                            )}
                            <span dir="auto" className="min-w-0 truncate">{project.name}</span>
                          </button>
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <button
                                type="button"
                                aria-label={t("Project options")}
                                title={t("Project options")}
                                className={ROW_MENU_TRIGGER}
                              >
                                <MoreHorizontal className="size-4" />
                              </button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="start" className={ROW_MENU} onCloseAutoFocus={keepFocus}>
                              {onNewThreadInProject ? (
                                <DropdownMenuItem
                                  onSelect={() => {
                                    onExpandProject?.(project.projectId, true)
                                    onNewThreadInProject(project.projectId)
                                    closeOnPhone()
                                  }}
                                >
                                  <Plus aria-hidden />
                                  {t("New chat")}
                                </DropdownMenuItem>
                              ) : null}
                              <DropdownMenuItem
                                onSelect={() => {
                                  keepFocusRef.current = true
                                  openProjectForm(project.projectId, project.name)
                                }}
                              >
                                <Pencil aria-hidden />
                                {t("Rename")}
                              </DropdownMenuItem>
                              <DropdownMenuItem onSelect={() => setDeletingProject(project)}>
                                <Trash2 aria-hidden />
                                {t("Delete")}
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                      )}
                      {isOpen ? (
                        <div className="flex flex-col gap-px pl-4" data-testid="ask-ai-project-chats">
                          {entry && entry.threads.length === 0 ? (
                            <p className="px-2.5 py-2 text-[13px] leading-5 text-muted-foreground">{t("No chats yet")}</p>
                          ) : (
                            entry?.threads.map((thread) => renderThread(thread, project.projectId))
                          )}
                          {entry?.canLoadMore ? (
                            <button
                              type="button"
                              onClick={() => onLoadMoreProject?.(project.projectId)}
                              className="flex h-8 items-center px-2.5 text-[13px] text-muted-foreground hover:text-foreground"
                            >
                              {t("Load older threads")}
                            </button>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  )
                })}
              </div>
            </div>
          ) : onCreateProject && projectsLoading ? (
            // While the projects load their group holds its place (its title over a row), so Recents never moves down under the reader.
            <div aria-hidden className="mb-4" data-testid="ask-ai-projects-loading">
              <p className="flex h-8 items-center px-2.5 text-[12px] font-medium leading-4 text-muted-foreground">{t("Projects")}</p>
              <div className="flex flex-col gap-px">
                <div className="flex h-11 items-center px-2.5 lg:h-9">
                  <Skeleton className="h-4 w-28" />
                </div>
              </div>
            </div>
          ) : null}
          <div className={`rounded-lg ${dropClass(RECENTS_DROP)}`} data-testid="ask-ai-recents" {...dropZone(RECENTS_DROP)}>
            <p className="flex h-8 items-center px-2.5 text-[12px] font-medium leading-4 text-muted-foreground">{t("Recents")}</p>
            {shownThreads.length === 0 ? (
              loadingThreads ? (
                <div aria-hidden data-testid="ask-ai-recents-loading" className="space-y-3 px-2.5 py-2">
                  <Skeleton className="h-4 w-40" />
                  <Skeleton className="h-4 w-32" />
                  <Skeleton className="h-4 w-36" />
                </div>
              ) : canLoadMore || pinnedThreads.length > 0 ? null : (
                <p className="px-2.5 py-2 text-[14px] leading-5 text-muted-foreground">{t("No threads yet")}</p>
              )
            ) : (
              <div className="flex flex-col gap-px">{shownThreads.map((thread) => renderThread(thread, "recents"))}</div>
            )}
          </div>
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
                <div ref={archivedRef} className="flex flex-col gap-px" data-testid="ask-ai-archived">
                  {archivedThreads.map((thread) =>
                    renaming === `archived:${thread.threadId}` ? (
                      renameForm(thread)
                    ) : (
                      <div
                        key={thread.threadId}
                        className={THREAD_ROW}
                      >
                        <span title={thread.title} dir="auto" className="min-w-0 flex-1 truncate px-2.5 py-2 text-[14px] leading-5 text-muted-foreground">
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
                        {chatActions ? chatMenu(thread, `archived:${thread.threadId}`, "archived") : null}
                      </div>
                    ),
                  )}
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
