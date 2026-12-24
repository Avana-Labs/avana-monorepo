import { MENU_SURFACE } from "@/app/lib/ui/menu-surface"
import { cn } from "@/lib/utils"

// The ⋯ menu's look, shared by the tables' rows (row-more-menu-panel.tsx) and Ask AI's chats (ask-ai-chat-menu.tsx).

/** Aave's row menu (Josue): the page's own surface, a hairline border, a faint shadow; it grows out of the ⋯ button. */
export const ROW_MENU_PANEL = cn(MENU_SURFACE, "menu-morph z-50 min-w-[200px] overflow-hidden p-1")
/** A quiet row: a thin grey icon and a grey name, both darker on a soft fill when pointed at. */
export const ROW_MENU_ITEM =
  "flex min-h-8 cursor-pointer select-none items-center gap-2.5 rounded-lg px-2.5 text-[13px] text-muted-foreground outline-none transition-colors data-[highlighted]:bg-hover data-[highlighted]:text-foreground [@media(pointer:coarse)]:min-h-10 [&_svg]:size-[15px] [&_svg]:shrink-0"
export const ROW_MENU_DIVIDER = "mx-1 my-1 h-px bg-border dark:bg-white/[0.07]"
