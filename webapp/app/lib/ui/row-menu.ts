import { MENU_SURFACE } from "@/app/lib/ui/menu-surface"
import { cn } from "@/lib/utils"

export const ROW_MENU_PANEL = cn(MENU_SURFACE, "menu-morph z-50 min-w-[200px] overflow-hidden p-1")
export const ROW_MENU_ITEM =
  "flex min-h-8 cursor-pointer select-none items-center gap-2.5 rounded-lg px-2.5 text-[13px] text-muted-foreground outline-none transition-colors data-[highlighted]:bg-hover data-[highlighted]:text-foreground [@media(pointer:coarse)]:min-h-10 [&_svg]:size-[15px] [&_svg]:shrink-0"
export const ROW_MENU_DIVIDER = "mx-1 my-1 h-px bg-border dark:bg-white/[0.07]"
