"use client"

import * as DropdownMenuPrimitive from "@radix-ui/react-dropdown-menu"
import {
  Archive,
  ChevronLeft,
  ChevronRight,
  Copy,
  Folder,
  FolderInput,
  FolderMinus,
  FolderPlus,
  Pencil,
  Pin,
  Trash2,
  Upload,
  type LucideIcon,
} from "lucide-react"
import { useRef, useState, type KeyboardEvent, type ReactNode } from "react"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { ROW_MENU_DIVIDER, ROW_MENU_ITEM, ROW_MENU_PANEL } from "@/app/lib/ui/row-menu"
import { cn } from "@/lib/utils"

/** A chat as its menu and pop-ups name it. */
export type AskAIChatRef = { threadId: string; title: string; projectId?: string }

/**
 * What the menus do beyond Rename, Move to project and Archive. Pin and Share come with the backend that has them
 * (askAIChats.ts): without it they are absent and the menu leaves them out.
 */
export type AskAIChatActions = {
  pinnedIds: ReadonlySet<string>
  onPin?: (threadId: string, pinned: boolean) => void
  onShare?: (chat: AskAIChatRef) => void
  onCopyLink: (threadId: string) => void
  onDelete: (chat: AskAIChatRef) => void
}

/** Where the chat sits: an archived one offers only what still works there. */
export type AskAIChatPlace = "open" | "archived"

const ITEM = cn(ROW_MENU_ITEM, "[@media(pointer:coarse)]:min-h-11")
// Closing, it takes no pointer: a row passed over would pull the caret out of the name field Rename opened.
const PANEL = cn(ROW_MENU_PANEL, "max-h-[min(70vh,420px)] w-max max-w-[260px] overflow-y-auto data-[state=closed]:pointer-events-none")
const ICON = { strokeWidth: 1.5, "aria-hidden": true } as const

function Entry({
  icon: Icon,
  iconClassName,
  label,
  hint,
  danger,
  keepOpen,
  onSelect,
}: {
  icon: LucideIcon
  iconClassName?: string
  label: string
  /** The letter that picks it while the menu is open. */
  hint?: string
  danger?: boolean
  keepOpen?: boolean
  onSelect: () => void
}) {
  return (
    <DropdownMenuPrimitive.Item
      className={cn(ITEM, danger && "text-danger data-[highlighted]:text-danger")}
      aria-keyshortcuts={hint}
      onSelect={(event) => {
        if (keepOpen) event.preventDefault()
        onSelect()
      }}
    >
      <Icon {...ICON} className={iconClassName} />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {hint ? (
        <span aria-hidden className="ps-4 text-[12px] text-muted-foreground/70 [@media(pointer:coarse)]:hidden">
          {hint}
        </span>
      ) : null}
    </DropdownMenuPrimitive.Item>
  )
}

/**
 * A chat's "…" menu (Josue, 24 Dec, after ChatGPT's): the same one on the chat's row in the list and beside the open
 * chat's title. P, R and A pick Pin, Rename and Archive while it is open.
 */
export function AskAIChatMenu({
  chat,
  place = "open",
  actions,
  projects,
  onRename,
  onArchive,
  onMove,
  onNewProject,
  children,
}: {
  chat: AskAIChatRef
  place?: AskAIChatPlace
  actions?: AskAIChatActions
  projects?: ReadonlyArray<{ projectId: string; name: string }>
  onRename?: () => void
  onArchive?: () => void
  onMove?: (projectId: string | null) => void
  onNewProject?: () => void
  /** The "…" button. */
  children: ReactNode
}) {
  const { t, language } = useTranslation()
  const [open, setOpen] = useState(false)
  // A phone has no room for a menu beside the menu: the projects take its place, with a row to go back.
  const [narrow, setNarrow] = useState(false)
  const [picking, setPicking] = useState(false)
  // Rename and New project put the caret in a field: the closing menu must not hand focus back to its button.
  const keepFocusRef = useRef(false)

  // "Share" is a portion of the whole elsewhere in the app, and is translated so: the verb goes by its longer name.
  const shareLabel = language === "EN" ? "Share" : t("Share chat")
  const pinned = Boolean(actions?.pinnedIds.has(chat.threadId))
  const onPin = place === "open" && actions?.onPin ? () => actions.onPin?.(chat.threadId, !pinned) : undefined
  const onShare = actions?.onShare ? () => actions.onShare?.(chat) : undefined
  const rename = onRename
    ? () => {
        keepFocusRef.current = true
        onRename()
      }
    : undefined
  const archive = place === "open" ? onArchive : undefined
  const canMove = place === "open" && Boolean(projects && onMove)
  const letters: Record<string, (() => void) | undefined> = { p: onPin, r: rename, a: archive }

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return
    // Keys typed in the projects beside it belong to them (typing a project's name finds it).
    if (picking || (event.target as HTMLElement).closest("[role=menu]") !== event.currentTarget) return
    // A keyboard in another script types no "p": its key does.
    const letter = /^[a-z]$/i.test(event.key) ? event.key.toLowerCase() : event.code.replace(/^Key/, "").toLowerCase()
    const run = letters[letter]
    if (!run) return
    // Before the menu's own "jump to the row that starts with this letter".
    event.preventDefault()
    setOpen(false)
    run()
  }

  const projectRows = canMove ? (
    <>
      {projects!
        .filter((project) => project.projectId !== chat.projectId)
        .map((project) => (
          <Entry key={project.projectId} icon={Folder} label={project.name} onSelect={() => onMove!(project.projectId)} />
        ))}
      {onNewProject ? (
        <Entry
          icon={FolderPlus}
          label={t("New project")}
          onSelect={() => {
            keepFocusRef.current = true
            onNewProject()
          }}
        />
      ) : null}
      {chat.projectId && projects!.some((project) => project.projectId === chat.projectId) ? (
        <Entry icon={FolderMinus} label={t("Remove from project")} onSelect={() => onMove!(null)} />
      ) : null}
    </>
  ) : null

  const moveRow = !canMove ? null : narrow ? (
    <DropdownMenuPrimitive.Item
      key="move"
      className={ITEM}
      onSelect={(event) => {
        event.preventDefault()
        setPicking(true)
      }}
    >
      <FolderInput {...ICON} />
      <span className="min-w-0 flex-1 truncate">{t("Move to project")}</span>
      <ChevronRight {...ICON} className="rtl:rotate-180" />
    </DropdownMenuPrimitive.Item>
  ) : (
    <DropdownMenuPrimitive.Sub key="move">
      <DropdownMenuPrimitive.SubTrigger className={cn(ITEM, "data-[state=open]:bg-hover data-[state=open]:text-foreground")}>
        <FolderInput {...ICON} />
        <span className="min-w-0 flex-1 truncate">{t("Move to project")}</span>
        <ChevronRight {...ICON} className="rtl:rotate-180" />
      </DropdownMenuPrimitive.SubTrigger>
      <DropdownMenuPrimitive.Portal>
        <DropdownMenuPrimitive.SubContent sideOffset={6} alignOffset={-5} collisionPadding={12} className={PANEL}>
          {projectRows}
        </DropdownMenuPrimitive.SubContent>
      </DropdownMenuPrimitive.Portal>
    </DropdownMenuPrimitive.Sub>
  )

  const first = [
    onPin ? <Entry key="pin" icon={Pin} iconClassName="rotate-45" label={pinned ? t("Unpin") : t("Pin")} hint="P" onSelect={onPin} /> : null,
    rename ? <Entry key="rename" icon={Pencil} label={t("Rename")} hint="R" onSelect={rename} /> : null,
    onShare ? <Entry key="share" icon={Upload} label={shareLabel} onSelect={onShare} /> : null,
    place === "open" && actions ? (
      <Entry key="copy" icon={Copy} iconClassName="-scale-x-100" label={t("Copy link")} onSelect={() => actions.onCopyLink(chat.threadId)} />
    ) : null,
  ]
  const last = [
    archive ? <Entry key="archive" icon={Archive} label={t("Archive")} hint="A" onSelect={archive} /> : null,
    actions ? <Entry key="delete" icon={Trash2} label={t("Delete")} danger onSelect={() => actions.onDelete(chat)} /> : null,
  ]
  const groups = [first, [moveRow], last].filter((group) => group.some(Boolean))

  return (
    <DropdownMenuPrimitive.Root
      modal={false}
      open={open}
      onOpenChange={(next) => {
        if (next) {
          keepFocusRef.current = false
          setPicking(false)
          setNarrow(Boolean(window.matchMedia?.("(max-width: 767px)").matches))
        }
        setOpen(next)
      }}
    >
      <DropdownMenuPrimitive.Trigger asChild>{children}</DropdownMenuPrimitive.Trigger>
      <DropdownMenuPrimitive.Portal>
        <DropdownMenuPrimitive.Content
          align="start"
          sideOffset={6}
          collisionPadding={12}
          className={PANEL}
          onKeyDown={onKeyDown}
          onCloseAutoFocus={(event) => {
            if (keepFocusRef.current) event.preventDefault()
          }}
          data-testid="ask-ai-chat-menu"
        >
          {picking ? (
            <>
              <Entry icon={ChevronLeft} iconClassName="rtl:rotate-180" label={t("Back")} keepOpen onSelect={() => setPicking(false)} />
              <DropdownMenuPrimitive.Separator className={ROW_MENU_DIVIDER} />
              {projectRows}
            </>
          ) : (
            groups.map((group, index) => (
              <div key={index} role="group">
                {index > 0 ? <DropdownMenuPrimitive.Separator className={ROW_MENU_DIVIDER} /> : null}
                {group}
              </div>
            ))
          )}
        </DropdownMenuPrimitive.Content>
      </DropdownMenuPrimitive.Portal>
    </DropdownMenuPrimitive.Root>
  )
}
