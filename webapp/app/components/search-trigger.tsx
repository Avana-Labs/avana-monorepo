"use client"

import { useHydrated } from "@/app/lib/siwe/use-siwe-auth"
import { Search } from "@/app/components/icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"
import { AskAssistantTrigger } from "./ask-assistant-trigger"
import { HEADER_ICON_BUTTON_CLASS } from "./site-chrome/chrome-styles"

/**
 * The header's search field: as tall as the header's icon buttons, on the muted input background and the hairline
 * border tokens, on the buttons' corner (`rounded-radius-control`, B1). It is a button that opens the palette, not an
 * input that searches by itself. No hover change: the darker border and text it took on hover read as a dark flash.
 */
export const HEADER_SEARCH_FIELD_CLASS =
  "hidden h-8 w-[220px] shrink-0 items-center gap-2 rounded-radius-control border border-border bg-input pe-1.5 ps-3 text-[13px] text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-brand/40 min-[1600px]:inline-flex [-webkit-tap-highlight-color:transparent]"

// The single source of truth for the header search trigger's markup. Both the
// real SearchCommand and the pre-hydration placeholder (search-command is a
// `ssr: false` dynamic import) render this, so the swap from placeholder to the
// hydrated component is visually seamless — no color/text flash on load.
//
// The full (non-iconOnly) shape is a pill that nests the "Ask AI" chip on its
// right edge, YouTube-style. It is therefore a <div> with two sibling buttons —
// the search area (opens the command dialog) and the Ask AI chip — since a
// <button> can't legally contain another <button>.
export function SearchTrigger({
  iconOnly = false,
  // "nav" matches the Dashboard muted chrome; "brand" is the phone-only cyan.
  tone = "nav",
  onClick,
  onIntent,
  onAskClick,
  open = false,
}: {
  iconOnly?: boolean
  tone?: "nav" | "brand" | "header"
  onClick?: () => void
  onIntent?: () => void
  onAskClick?: () => void
  /** Whether the palette is open: the header's icon then stays cyan until it closes, like the other header panels. */
  open?: boolean
}) {
  const { t } = useTranslation()
  const hydrated = useHydrated()
  const dialogState = { "aria-haspopup": "dialog", "aria-expanded": open, "data-state": open ? "open" : "closed" } as const

  if (tone === "header" && !iconOnly) {
    // The desktop header's search: a muted field from 1600px, the icon button below it. Under 1600px the header,
    // with the network switch's labels and a nav up to ~190px longer in Portuguese, Spanish and French, leaves no
    // room for a 220px field. Both open the same palette; CSS shows one, so only one is ever focusable.
    return (
      <>
        <button
          type="button"
          data-search-field=""
          aria-label={t("Search")}
          aria-keyshortcuts="/ Control+K Meta+K"
          {...dialogState}
          disabled={!hydrated}
          onClick={onClick}
          onPointerEnter={onIntent}
          onFocus={onIntent}
          className={HEADER_SEARCH_FIELD_CLASS}
        >
          <Search aria-hidden className="size-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate text-start">{t("Search")}</span>
          <kbd
            aria-hidden
            className="inline-flex h-5 min-w-5 items-center justify-center rounded border border-border px-1 font-sans text-[11px] leading-none text-muted-foreground"
          >
            /
          </kbd>
        </button>
        <button
          type="button"
          data-search-icon=""
          aria-label={t("Explore Avana")}
          aria-keyshortcuts="/ Control+K Meta+K"
          {...dialogState}
          disabled={!hydrated}
          onClick={onClick}
          onPointerEnter={onIntent}
          onFocus={onIntent}
          className={cn(HEADER_ICON_BUTTON_CLASS, "min-[1600px]:hidden")}
        >
          <Search className="h-[18px] w-[18px]" />
        </button>
      </>
    )
  }

  if (iconOnly) {
    return (
      <button
        type="button"
        aria-label={t("Explore Avana")}
        disabled={!hydrated}
        onClick={onClick}
        onPointerEnter={onIntent}
        onFocus={onIntent}
        onTouchStart={onIntent}
        className={
          tone === "header"
            ? HEADER_ICON_BUTTON_CLASS
            : tone === "brand"
            ? "inline-flex h-10 w-10 items-center justify-center text-[#01AACF] transition hover:text-[#01AACF]/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:ring-offset-2 focus-visible:ring-offset-background [-webkit-tap-highlight-color:transparent]"
            : "inline-flex h-10 w-10 items-center justify-center text-muted-foreground transition-colors hover:text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:ring-offset-2 focus-visible:ring-offset-background dark:hover:text-[#7DDCFF] [-webkit-tap-highlight-color:transparent]"
        }
      >
        <Search className={tone === "header" ? "h-[18px] w-[18px]" : "h-5 w-5"} />
      </button>
    )
  }

  // No press bounce: nothing in the header moves when it is clicked or focused.
  return (
    <div className="flex h-9 w-full origin-center items-center rounded-full border border-[#e6e6e6] bg-[#fafafa] pe-1 ps-3.5 shadow-none lg:h-10 lg:pe-1 lg:ps-4 dark:border-border/60 dark:bg-surface-2">
      <button
        type="button"
        data-search-area=""
        aria-label={t("Explore Avana")}
        disabled={!hydrated}
        onClick={onClick}
        onPointerEnter={onIntent}
        onFocus={onIntent}
        onTouchStart={onIntent}
        className="flex h-full min-w-0 flex-1 items-center gap-2.5 bg-transparent text-left text-[14px] font-normal tracking-[-0.01em] text-[#767676] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:ring-offset-2 focus-visible:ring-offset-background lg:gap-3 lg:text-[15px] dark:text-muted-foreground"
      >
        <Search className="h-4 w-4 shrink-0 text-[#8a8a8a] dark:text-muted-foreground/80 lg:h-[17px] lg:w-[17px]" />
        <span className="min-w-0 flex-1 truncate">{t("Explore Avana")}</span>
      </button>
      <AskAssistantTrigger onClick={onAskClick} />
    </div>
  )
}
