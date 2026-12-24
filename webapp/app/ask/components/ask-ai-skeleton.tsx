"use client"

import { ArrowUp, CalendarClock, Mic, Plus, Search } from "lucide-react"
import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { Composer, ComposerBar } from "@/components/elements/composer"
import { Skeleton } from "@/components/ui/skeleton"
import {
  ASK_AI_GREETING_COUNT,
  ASK_AI_GREETING_PICK_KEY,
  askAIAnytimeGreetingLines,
  askAIGreetingLines,
  askAIGreetingPick,
  formatAskAIGreeting,
} from "@/app/lib/ask-ai/greeting"
import { cn } from "@/lib/utils"
import { AskAIBetaNote } from "./ask-ai-quota-card"
import { ASK_AI_GREETING_CLASS, ASK_AI_MAIN_CLASS, ASK_AI_WELCOME_CLASS } from "./ask-ai-frame"
import { AskAIRail, AskAISidebarGlyph } from "./ask-ai-rail"
import { AskAIStarterRows } from "./ask-ai-starter-rows"
import { leaveAskAIEarlyInput, readAskAIEarlyText, resumeAskAIEarlyInput, writeAskAIEarlyText } from "./ask-ai-early-text"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useHydrated } from "@/app/lib/siwe/use-siwe-auth"
import { useCspNonce } from "@/app/lib/csp-nonce"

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

// Runs as the HTML is read, before the first paint: this visit's greeting (greeting.ts), in the page's language. It
// picks one line, by the visitor's own clock when it is the time-of-day line, and leaves the pick on `window` for the
// page, which then says the same words (`askAIGreetingPick`).
const greetingScript = (dayLines: readonly string[], anytime: readonly string[]) => {
  const quote = (line: string) => JSON.stringify(line).replace(/</g, "\\u003c")
  const [morning, afternoon, evening, late] = dayLines.map(quote)
  const key = JSON.stringify(ASK_AI_GREETING_PICK_KEY)
  return `(function(){var s=document.currentScript,h=s&&s.previousElementSibling;if(!h||h.textContent)return;var w=window,i=w[${key}],c=${ASK_AI_GREETING_COUNT};if(typeof i!=="number"||i<0||i>=c||i%1){i=Math.floor(Math.random()*c);w[${key}]=i}var a=[${anytime.map(quote).join(",")}],n=new Date().getHours();h.textContent=i>0?a[i-1]:n>=5&&n<12?${morning}:n>=12&&n<17?${afternoon}:n>=17&&n<22?${evening}:${late}})()`
}

// The first load draws the empty view itself (greeting, composer, starter chips), not a skeleton of it, so opening Ask
// AI shows the page at once and the live page replaces it in place. Its main is the page's (ASK_AI_MAIN_CLASS).
export function AskAILoadingBody() {
  const { t } = useTranslation()
  const hydrated = useHydrated()
  // The greeting script runs under the page's strict CSP only with the request's nonce.
  const nonce = useCspNonce()
  // The same words the live page says (no name yet), so the heading never swaps. Written on the first paint: the
  // server cannot know the visitor's clock, so the HTML carries a one-line script that writes the local greeting
  // before the page shows, and the client renders take it from their own clock (Josue, 22 Dec: the empty heading).
  // The first copy hydrates the server's HTML, so it starts as the server drew it and reads the device in its effect;
  // the copies after it (the page draws this view up to five times as it boots) start from the device at once, so
  // none of them blinks an empty heading or moves the box.
  const [greetingAt, setGreetingAt] = useState<Date | null>(() => (loadingViewReady ? new Date() : null))
  const greeting = greetingAt ? formatAskAIGreeting(null, greetingAt, { guest: true, t, pick: askAIGreetingPick() }) : ""
  const [resuming, setResuming] = useState(() => (loadingViewReady ? readResuming() : false))
  // A wait past SLOW_LOAD_MS (A8, 22 Dec: a guest's session and chat list took 17-45 s on Sepolia, behind a box that
  // could not be typed in and said nothing) says so in the box itself, so nothing on the page moves.
  const [slow, setSlow] = useState(() => loadingSince !== null && Date.now() - loadingSince >= SLOW_LOAD_MS)
  // The box takes words from the first paint: what is typed goes to the next copy, then to the live composer.
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const [typed, setTyped] = useState(() => (loadingViewReady ? readAskAIEarlyText() : ""))
  useLayoutEffect(() => {
    const el = inputRef.current
    // Words typed in the server's HTML before React took it over are only in the box itself.
    if (el?.value && !readAskAIEarlyText()) writeAskAIEarlyText(el.value)
    setTyped(readAskAIEarlyText())
    resumeAskAIEarlyInput(el)
    return () => leaveAskAIEarlyInput(el)
  }, [])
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
          {t("New chat")}
        </div>
        <button type="button" tabIndex={-1} onClick={() => (earlyClick = "search")} className={SKELETON_NAV_ROW} data-testid="ask-ai-loading-search">
          <Search className={SKELETON_NAV_ICON} />
          {t("Search")}
        </button>
        <button type="button" tabIndex={-1} onClick={() => (earlyClick = "checkins")} className={SKELETON_NAV_ROW} data-testid="ask-ai-loading-checkins">
          <CalendarClock className={SKELETON_NAV_ICON} />
          {t("Check-ins")}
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
      {/* The live list's rail of icons (ask-ai-rail), where the list starts closed: 768 to 1439px. */}
      <AskAIRail
        className="min-[1440px]:hidden"
        onSearch={() => (earlyClick = "search")}
        onCheckins={() => (earlyClick = "checkins")}
      />
      <section className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-background">
        {/* The live page's top row exactly (ask-ai-thread: h-12, px-3 sm:px-4), so nothing under it moves on the swap. */}
        <div className="flex h-12 shrink-0 items-center gap-2 px-3 sm:px-4">
          {/* The list toggle: the rail's from 768px, the row's again from 1440px, where the list starts open. */}
          <span aria-hidden className="inline-flex size-8 shrink-0 items-center justify-center text-muted-foreground md:max-[1439px]:hidden">
            <AskAISidebarGlyph />
          </span>
          {/* The right panel's toggle (ask-ai-thread), from 1024px. */}
          <span aria-hidden className="ml-auto inline-flex size-8 items-center justify-center text-muted-foreground max-lg:hidden">
            <span className="relative block h-4 w-[18px] rounded-[3px] border border-current">
              <span className="absolute bottom-0 right-[5px] top-0 border-l border-current" />
            </span>
          </span>
        </div>
        <div className="flex min-h-0 flex-1 flex-col [--thread-max-width:48rem]">
          {/* The live page's new chat (ask-ai-thread `welcome`): the same blocks, so it takes over without a move. */}
          <div className={cn("mx-auto flex w-full max-w-[48rem] flex-1 flex-col px-4", resuming ? "pt-4" : "md:pb-12")}>
            {resuming ? (
              <AskAIThreadSkeleton />
            ) : (
              <>
                <div aria-hidden className="hidden flex-1 md:block" />
                <div data-testid="ask-ai-loading-welcome" className={ASK_AI_WELCOME_CLASS}>
                  <h1 suppressHydrationWarning className={cn("min-h-[30px] md:min-h-[34px]", ASK_AI_GREETING_CLASS)}>
                    {greeting}
                  </h1>
                  {/* Only in the server's HTML and the render that hydrates it: a script React creates on the client never
                      runs and logs "Encountered a script tag" (22 Dec), and those copies have the greeting already. */}
                  {hydrated ? null : (
                    <script
                      nonce={nonce}
                      // The browser hides a nonce once read, so the hydrating render sees it empty.
                      suppressHydrationWarning
                      dangerouslySetInnerHTML={{ __html: greetingScript(askAIGreetingLines(t), askAIAnytimeGreetingLines(t)) }}
                    />
                  )}
                </div>
                <AskAIStarterRows className="md:hidden" />
              </>
            )}
            <div className={cn("flex flex-col gap-4 bg-background pb-4", resuming ? "mt-auto md:pb-6" : "md:pb-0")}>
              <div className="relative">
                <Composer className="max-w-none">
                  {/* One line either way: a reopened chat's thin input, or a new chat's (ask-ai-thread `thin`, `line`). */}
                  <ComposerBar className="relative bg-card py-1.5">
                    <textarea
                      ref={inputRef}
                      data-ask-ai-composer
                      value={typed}
                      onChange={(event) => {
                        writeAskAIEarlyText(event.currentTarget.value)
                        setTyped(event.currentTarget.value)
                      }}
                      // Nothing can be sent yet: Enter keeps the words as they are rather than breaking the line.
                      onKeyDown={(event) => {
                        if (event.key === "Enter" && !event.shiftKey) event.preventDefault()
                      }}
                      rows={1}
                      enterKeyHint="send"
                      aria-label={t("Ask Avana a question")}
                      placeholder={resuming ? t("Ask Avana a question") : t("Ask Avana")}
                      data-testid="ask-ai-loading-input"
                      className={cn(
                        "h-9 min-h-9 w-full resize-none overflow-hidden whitespace-nowrap bg-transparent py-1.5 pl-11 pr-24 text-base leading-6 outline-none",
                        slow ? "placeholder:text-transparent" : "placeholder:text-muted-foreground/60",
                      )}
                    />
                    {slow && !typed ? (
                      <span
                        data-testid="ask-ai-loading-connecting"
                        className="pointer-events-none absolute left-[3.4rem] top-1/2 -translate-y-1/2 text-base leading-6 text-muted-foreground/60"
                      >
                        {t("Connecting…")}
                      </span>
                    ) : null}
                    <span className="pointer-events-none absolute left-2.5 top-1/2 inline-flex size-9 -translate-y-1/2 items-center justify-center text-foreground">
                      <Plus className="size-6" strokeWidth={1.5} aria-hidden />
                    </span>
                    <div className="pointer-events-none absolute right-2.5 top-1/2 flex -translate-y-1/2 items-center gap-1.5">
                      <span className="inline-flex size-9 items-center justify-center text-muted-foreground">
                        <Mic className="size-[18px]" aria-hidden />
                      </span>
                      <span className="inline-flex size-9 items-center justify-center rounded-full bg-foreground/15 text-foreground/40">
                        <ArrowUp className="size-[18px]" aria-hidden />
                      </span>
                    </div>
                  </ComposerBar>
                </Composer>
                {/* The live status row's height (AskAIStatusRow); a new chat's hangs under the input from 768px. */}
                <div aria-hidden className={cn("mt-2 h-4", resuming ? "" : "md:absolute md:inset-x-0 md:top-full")} />
              </div>
            </div>
            {resuming ? null : <div aria-hidden className="hidden flex-1 md:block" />}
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
