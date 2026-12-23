/** The header Search modal's surface: centred, its colour, radius, overlay and width. Ask AI's action pop-up reuses it. */
export const SEARCH_MODAL_CLASS =
  // Phones: a column, so the results list takes the sheet's height at rest and when dragged to the full screen.
  "max-md:flex max-md:flex-col max-h-[min(620px,calc(100dvh-96px))] w-full max-w-[600px] gap-0 overflow-hidden rounded-radius-xl border-border bg-background p-0 shadow-[0_24px_80px_rgba(15,23,42,0.22)] sm:w-[calc(100vw-24px)] sm:rounded-radius-xl [&>button]:right-3.5 [&>button]:top-3.5 [&>button]:rounded-full"
