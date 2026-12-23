"use client"

import { ArrowUp, CalendarClock, Mic, Plus, Search } from "lucide-react"
import { useEffect, useState } from "react"
import { Composer, ComposerBar } from "@/components/elements/composer"
import { Skeleton } from "@/components/ui/skeleton"
import { askAIGreetingLines, formatAskAIGreeting } from "@/app/lib/ask-ai/greeting"
import { AskAIBetaNote } from "./ask-ai-quota-card"
import { ASK_AI_MAIN_CLASS } from "./ask-ai-frame"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useHydrated } from "@/app/lib/siwe/use-siwe-auth"

// Matches the live list's rows (ask-ai-thread-list.tsx NAV_ROW), so the page swaps in without a shift.
const SKELETON_NAV_ROW = "flex h-9 items-center gap-3 rounded-lg px-2.5 text-left text-[14px] font-normal leading-5 text-foreground"
const SKELETON_NAV_ICON = "size-[18px] shrink-0 text-foreground/70"

// A click on the loading view's Search or Check-ins row is kept and opened by the live list when it mounts, so a
// click made before the page is ready is never lost (17 Dec: "the first click did nothing").
type EarlyClick = "search" | "checkins"
let earlyClick: EarlyClick | null = null
export function takeAskAIEarlyClick(): EarlyClick | null {
  const taken = earlyClick
  earlyClick = null
  return taken
}

export function AskAIHeaderTitleSkeleton() {
  return <Skeleton data-testid="ask-ai-header-skeleton" className="mx-auto h-5 w-24 rounded-full" />
}

// Message-only fallback used after Ask AI has initialized, such as when the user
// switches threads. Initial page loading uses the complete shell below.
export function AskAIThreadSkeleton() {
  return (
    <div data-testid="ask-ai-thread-skeleton" className="flex w-full flex-col gap-7 pt-10" aria-hidden>
      <Skeleton className="ml-auto h-8 w-[38%] rounded-2xl" />
      <div className="space-y-2.5">
        <Skeleton className="h-3.5 w-[72%] rounded-full" />
        <Skeleton className="h-3.5 w-[58%] rounded-full" />
        <Skeleton className="h-3.5 w-[44%] rounded-full" />
      </div>
      <Skeleton className="ml-auto h-8 w-[30%] rounded-2xl" />
      <div className="space-y-2.5">
        <Skeleton className="h-3.5 w-[64%] rounded-full" />
        <Skeleton className="h-3.5 w-[50%] rounded-full" />
      </div>
    </div>
  )
}

// Where the page keeps the open chat between visits (ask-ai-page-client). With one stored, the page is reopening an
// old chat, so the load shows the message skeleton; otherwise it shows the real empty view straight away.
const ACTIVE_THREAD_STORAGE_KEY = "avana.ask-ai.active-thread"
/** Set on this device while it has chats (a guest's welcome waits for its list when set). */
export const ASK_AI_HAS_CHATS_KEY = "avana.ask-ai.has-chats"

let loadingViewReady = false

/**
 * When this visit's loading view first showed. The view is drawn up to five times as the page boots, so the wait is
 * timed across those copies; the live page clears it (`resetAskAILoadingClock`) so the next visit starts afresh.
 */
let loadingSince: number | null = null
/** A wait shorter than this shows no hint, so a quick load never flashes one. */
const SLOW_LOAD_MS = 1_500

export function resetAskAILoadingClock(): void {
  loadingSince = null
}

function readResuming(): boolean {
  try {
    // Only a chat this tab had open is reopened: otherwise Ask AI lands on a new chat, the empty view.
    // Kept per network (ask-ai-page-client `askActiveThreadKey`); a reload that lands on /ask clears them before the page reads them.
    return [ACTIVE_THREAD_STORAGE_KEY, `${ACTIVE_THREAD_STORAGE_KEY}.sandbox`, `${ACTIVE_THREAD_STORAGE_KEY}.sepolia`].some((key) =>
      Boolean(window.sessionStorage.getItem(key)),
    )
  } catch {
    return false
  }
}

// Runs as the HTML is read, before the first paint: the greeting the visitor's own clock gives (greeting.ts's lines),
// in the page's language.
const greetingScript = (lines: readonly string[]) => {
  const [morning, afternoon, evening, late] = lines.map((line) => JSON.stringify(line).replace(/</g, "\\u003c"))
  return `(function(){var s=document.currentScript,h=s&&s.previousElementSibling;if(!h||h.textContent)return;var n=new Date().getHours();h.textContent=n>=5&&n<12?${morning}:n>=12&&n<17?${afternoon}:n>=17&&n<22?${evening}:${late}})()`
}

// The first load draws the empty view itself (greeting, composer, starter chips), not a skeleton of it, so opening Ask
// AI shows the page at once and the live page replaces it in place. Its main is the page's (ASK_AI_MAIN_CLASS).
export function AskAILoadingBody() {
  const { t } = useTranslation()
  const hydrated = useHydrated()
  // The same words the live page says (no name yet), so the heading never swaps. Written on the first paint: the
  // server cannot know the visitor's clock, so the HTML carries a one-line script that writes the local greeting
  // before the page shows, and the client renders take it from their own clock (Josue, 22 Dec: the empty heading).
  // The first copy hydrates the server's HTML, so it starts as the server drew it and reads the device in its effect;
  // the copies after it (the page draws this view up to five times as it boots) start from the device at once, so
  // none of them blinks an empty heading or moves the box.
  const [greetingAt, setGreetingAt] = useState<Date | null>(() => (loadingViewReady ? new Date() : null))
  const greeting = greetingAt ? formatAskAIGreeting(null, greetingAt, { guest: true, t }) : ""
  const [resuming, setResuming] = useState(() => (loadingViewReady ? readResuming() : false))
  // A wait past SLOW_LOAD_MS (A8, 22 Dec: a guest's session and chat list took 17-45 s on Sepolia, behind a box that
  // could not be typed in and said nothing) says so in the box itself, so nothing on the page moves.
  const [slow, setSlow] = useState(() => loadingSince !== null && Date.now() - loadingSince >= SLOW_LOAD_MS)
  useEffect(() => {
    loadingViewReady = true
    setGreetingAt(new Date())
    setResuming(readResuming())
    loadingSince ??= Date.now()
    const left = SLOW_LOAD_MS - (Date.now() - loadingSince)
    if (left <= 0) {
      setSlow(true)
      return
    }
    const timer = window.setTimeout(() => setSlow(true), left)
    return () => window.clearTimeout(timer)
  }, [])
  return (
    <main data-testid="ask-ai-loading-body" aria-label="Loading Ask AI" aria-busy className={ASK_AI_MAIN_CLASS}>
      {/* From lg the chat list sits on the left, as the live page draws it: its rows, then the recent chats in grey (B1d). */}
      <aside aria-hidden className="hidden w-[260px] shrink-0 flex-col gap-0.5 bg-muted/20 p-3 min-[1440px]:flex">
        <div className={SKELETON_NAV_ROW}>
          <Plus className={SKELETON_NAV_ICON} />
          New chat
        </div>
        <button type="button" tabIndex={-1} onClick={() => (earlyClick = "search")} className={SKELETON_NAV_ROW} data-testid="ask-ai-loading-search">
          <Search className={SKELETON_NAV_ICON} />
          Search
        </button>
        <button type="button" tabIndex={-1} onClick={() => (earlyClick = "checkins")} className={SKELETON_NAV_ROW} data-testid="ask-ai-loading-checkins">
          <CalendarClock className={SKELETON_NAV_ICON} />
          Check-ins
        </button>
        <div className="mt-7 space-y-3 px-2.5">
          <Skeleton className="h-3 w-16" />
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-4 w-36" />
        </div>
        <div className="mt-auto">
          <AskAIBetaNote className="" />
        </div>
      </aside>
      <section className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-background">
        {/* The live page's top row exactly (ask-ai-thread: h-12, px-3 sm:px-4), so nothing under it moves on the swap. */}
        <div className="flex h-12 shrink-0 items-center gap-2 px-3 sm:px-4">
          <span aria-hidden className="inline-flex size-8 items-center justify-center text-muted-foreground">
            <span className="relative block h-4 w-[18px] rounded-[3px] border border-current">
              <span className="absolute bottom-0 left-[5px] top-0 border-l border-current" />
            </span>
          </span>
          {/* The right panel's toggle (ask-ai-thread), from 1024px. */}
          <span aria-hidden className="ml-auto inline-flex size-8 items-center justify-center text-muted-foreground max-lg:hidden">
            <span className="relative block h-4 w-[18px] rounded-[3px] border border-current">
              <span className="absolute bottom-0 right-[5px] top-0 border-l border-current" />
            </span>
          </span>
        </div>
        <div className="flex min-h-0 flex-1 flex-col [--thread-max-width:48rem]">
          <div
            className={`mx-auto flex w-full max-w-[48rem] flex-1 flex-col px-4 pt-4 ${resuming ? "" : "justify-center"}`}
          >
            {resuming ? (
              <AskAIThreadSkeleton />
            ) : (
              <div data-testid="ask-ai-loading-welcome" className="mb-6 flex flex-col items-center px-4 text-center">
                <h1 suppressHydrationWarning className="min-h-[30px] text-[24px] font-normal leading-[30px] tracking-[-0.02em]">
                  {greeting}
                </h1>
                {/* Only in the server's HTML and the render that hydrates it: a script React creates on the client never
                    runs and logs "Encountered a script tag" (22 Dec), and those copies have the greeting already. */}
                {hydrated ? null : <script dangerouslySetInnerHTML={{ __html: greetingScript(askAIGreetingLines(t)) }} />}
              </div>
            )}
            <div className={`flex flex-col gap-4 bg-background pb-4 md:pb-6 ${resuming ? "mt-auto" : ""}`}>
             <div>
              <Composer className="max-w-none">
                {/* A chat being reopened has messages, so its input is the live page's thin line. */}
                <ComposerBar className={`relative bg-card ${resuming ? "py-1.5" : ""}`}>
                  <textarea
                    disabled
                    rows={1}
                    aria-label={t("Ask Avana a question")}
                    // The live placeholder always sizes the box, also while "Connecting…" shows over it: a shorter
                    // placeholder fits one line on a phone and the box grew 12px when the page swapped in.
                    placeholder={resuming ? t("Ask Avana a question") : t("Ask Avana about markets, your positions, or how it works…")}
                    data-testid="ask-ai-loading-input"
                    // Sized as the live composer (ask-ai-thread): content-sized, so a placeholder that wraps on a
                    // phone makes both boxes 96px and the greeting above them does not move when the page swaps in.
                    className={`${resuming ? "h-9 min-h-9 overflow-hidden whitespace-nowrap py-1.5 pl-11 pr-24" : "max-h-48 min-h-[5.25rem] [field-sizing:content] px-2.5 pb-11 pt-1"} w-full resize-none bg-transparent text-base leading-6 outline-none ${slow ? "placeholder:text-transparent" : "placeholder:text-muted-foreground/60"}`}
                  />
                  {slow ? (
                    <span
                      data-testid="ask-ai-loading-connecting"
                      className={`pointer-events-none absolute text-base leading-6 text-muted-foreground/60 ${resuming ? "left-[3.4rem] top-1/2 -translate-y-1/2" : "left-2.5 top-2.5 px-2.5 pt-1"}`}
                    >
                      {t("Connecting…")}
                    </span>
                  ) : null}
                  <span className={`pointer-events-none absolute left-2.5 inline-flex size-9 items-center justify-center text-muted-foreground ${resuming ? "top-1/2 -translate-y-1/2" : "bottom-2.5"}`}>
                    <Plus className="size-[18px]" aria-hidden />
                  </span>
                  <div className={`pointer-events-none absolute right-2.5 flex items-center gap-1.5 ${resuming ? "top-1/2 -translate-y-1/2" : "bottom-2.5"}`}>
                    <span className="inline-flex size-9 items-center justify-center text-muted-foreground">
                      <Mic className="size-[18px]" aria-hidden />
                    </span>
                    <span className="inline-flex size-9 items-center justify-center rounded-full bg-foreground/15 text-foreground/40">
                      <ArrowUp className="size-[18px]" aria-hidden />
                    </span>
                  </div>
                </ComposerBar>
              </Composer>
              {/* The live status row's height (AskAIStatusRow), so the input does not move when the page swaps in. */}
              <div aria-hidden className="mt-2 h-4" />
             </div>
            </div>
          </div>
        </div>
      </section>
      {/* The right panel's place and sections (Environment, Settings, Your positions), in grey until they load. */}
      <aside aria-hidden className="relative flex w-[320px] shrink-0 flex-col gap-5 border-l border-border/40 px-5 pt-6 max-[1439px]:hidden">
        {[4, 3, 5].map((rows, section) => (
          <div key={section} className="space-y-4">
            <Skeleton className="h-3.5 w-24" />
            {Array.from({ length: rows }, (_, row) => (
              <div key={row} className="flex items-center gap-2.5">
                <Skeleton className="size-4 shrink-0 rounded" />
                <Skeleton className="h-3.5 flex-1" />
              </div>
            ))}
          </div>
        ))}
      </aside>
    </main>
  )
}
