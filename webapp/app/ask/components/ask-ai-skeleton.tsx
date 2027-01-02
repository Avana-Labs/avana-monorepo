"use client"

import { ArrowUp, Mic, Plus } from "lucide-react"
import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { Composer, ComposerBar } from "@/components/elements/composer"
import { Skeleton } from "@/components/ui/skeleton"
import {
  ASK_AI_GREETING_COUNT,
  ASK_AI_GREETING_PICK_KEY,
  ASK_AI_RETURNING_PICK,
  askAIAnytimeGreetingLines,
  askAIGreetingLines,
  askAIGreetingPick,
  formatAskAIGreeting,
} from "@/app/lib/ask-ai/greeting"
import { cn } from "@/lib/utils"
import {
  ASK_AI_COLUMN_CLASS,
  ASK_AI_COMPOSER_LINE_PAD,
  ASK_AI_COMPOSER_SURFACE,
  ASK_AI_GREETING_CLASS,
  ASK_AI_MAIN_CLASS,
  ASK_AI_PLACEHOLDER_CLASS,
  ASK_AI_WELCOME_CLASS,
} from "./ask-ai-frame"
import { AskAIRail, AskAISidebarGlyph } from "./ask-ai-rail"
import { AskAIStarterRows } from "./ask-ai-starter-rows"
import { leaveAskAIEarlyInput, readAskAIEarlyText, resumeAskAIEarlyInput, writeAskAIEarlyText } from "./ask-ai-early-text"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useHydrated } from "@/app/lib/siwe/use-siwe-auth"
import { useCspNonce } from "@/app/lib/csp-nonce"

// A click on the loading view's Search or Check-ins row is kept and opened by the live list when it mounts, so a click made before the page is ready is never lost ("the first click did nothing").
type EarlyClick = "search" | "checkins"
let earlyClick: EarlyClick | null = null
export function takeAskAIEarlyClick(): EarlyClick | null {
  const taken = earlyClick
  earlyClick = null
  return taken
}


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

// Where the page keeps the open chat between visits (ask-ai-page-client). With one stored, the page is reopening an old chat, so the load shows the message skeleton; otherwise it shows the real empty view straight away.
const ACTIVE_THREAD_STORAGE_KEY = "avana.ask-ai.active-thread"
/** One mark for every network: a person has one chat list on Sandbox and Sepolia. */
export const ASK_AI_HAS_CHATS_KEY = "avana.ask-ai.has-chats"
/** The marks pages built before the one chat list kept per network: still read, and cleared once the list is read. */
export const ASK_AI_NETWORK_HAS_CHATS_KEYS = [`${ASK_AI_HAS_CHATS_KEY}.sandbox`, `${ASK_AI_HAS_CHATS_KEY}.sepolia`]
const HAS_CHATS_KEYS = [ASK_AI_HAS_CHATS_KEY, ...ASK_AI_NETWORK_HAS_CHATS_KEYS]

/** Whether this browser has had chats, so the greeting may welcome the person back. */
export function readAskAIReturning(): boolean {
  try {
    return HAS_CHATS_KEYS.some((key) => Boolean(window.localStorage.getItem(key)))
  } catch {
    return false
  }
}

let loadingViewReady = false

let loadingSince: number | null = null
/** A wait shorter than this shows no hint, so a quick load never flashes one. */
const SLOW_LOAD_MS = 1_500

export function resetAskAILoadingClock(): void {
  loadingSince = null
}

function readResuming(): boolean {
  try {
    // Only a chat this tab had open is reopened: otherwise Ask AI lands on a new chat, the empty view.
    return [ACTIVE_THREAD_STORAGE_KEY, `${ACTIVE_THREAD_STORAGE_KEY}.sandbox`, `${ACTIVE_THREAD_STORAGE_KEY}.sepolia`].some((key) =>
      Boolean(window.sessionStorage.getItem(key)),
    )
  } catch {
    return false
  }
}

const greetingScript = (dayLines: readonly string[], anytime: readonly string[]) => {
  const quote = (line: string) => JSON.stringify(line).replace(/</g, "\\u003c")
  const [morning, afternoon, evening, late] = dayLines.map(quote)
  const key = JSON.stringify(ASK_AI_GREETING_PICK_KEY)
  const chatKeys = HAS_CHATS_KEYS.map((chatKey) => JSON.stringify(chatKey)).join(",")
  return `(function(){var s=document.currentScript,h=s&&s.previousElementSibling;if(!h||h.textContent)return;var w=window,i=w[${key}],c=${ASK_AI_GREETING_COUNT},r=false;if(typeof i!=="number"||i<0||i>=c||i%1){i=Math.floor(Math.random()*c);w[${key}]=i}try{r=[${chatKeys}].some(function(k){return !!w.localStorage.getItem(k)})}catch(e){}var a=[${anytime.map(quote).join(",")}],n=new Date().getHours(),j=i===${ASK_AI_RETURNING_PICK}&&!r?0:i;h.textContent=j>0?a[j-1]:n>=5&&n<12?${morning}:n>=12&&n<17?${afternoon}:n>=17&&n<22?${evening}:${late}})()`
}

/** `quiet`: no "Connecting…" hint, for a view that is not waiting on anything. */
export function AskAILoadingBody({ quiet = false }: { quiet?: boolean } = {}) {
  const { t } = useTranslation()
  const hydrated = useHydrated()
  // The greeting script runs under the page's strict CSP only with the request's nonce.
  const nonce = useCspNonce()
  // The same words the live page says (no name yet), so the heading never swaps.
  const [greetingAt, setGreetingAt] = useState<Date | null>(() => (loadingViewReady ? new Date() : null))
  const greeting = greetingAt ? formatAskAIGreeting(null, greetingAt, { guest: true, t, pick: askAIGreetingPick(), returning: readAskAIReturning() }) : ""
  const [resuming, setResuming] = useState(() => (loadingViewReady ? readResuming() : false))
  const [slowLoad, setSlow] = useState(() => loadingSince !== null && Date.now() - loadingSince >= SLOW_LOAD_MS)
  const slow = slowLoad && !quiet
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const [typed, setTyped] = useState(() => (loadingViewReady ? readAskAIEarlyText() : ""))
  useLayoutEffect(() => {
    const el = inputRef.current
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
      {/* The live list starts closed on every screen: its rail of icons (ask-ai-rail) from 768px. */}
      <AskAIRail onSearch={() => (earlyClick = "search")} onCheckins={() => (earlyClick = "checkins")} />
      <section className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-background">
        {/* The live page's top row exactly (ask-ai-thread: h-12, px-3 sm:px-4), so nothing under it moves on the swap. */}
        <div className="flex h-12 shrink-0 items-center gap-2 px-3 sm:px-4">
          {/* The list toggle on phones; from 768px the rail has it. */}
          <span aria-hidden className="inline-flex size-8 shrink-0 items-center justify-center text-muted-foreground md:hidden">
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
          <div className={cn(ASK_AI_COLUMN_CLASS, resuming ? "pt-4" : "md:pb-12")}>
            {resuming ? (
              <AskAIThreadSkeleton />
            ) : (
              <>
                <div aria-hidden className="hidden flex-1 md:block" />
                <div data-testid="ask-ai-loading-welcome" className={ASK_AI_WELCOME_CLASS}>
                  <h1 suppressHydrationWarning className={cn("min-h-[28.8px]", ASK_AI_GREETING_CLASS)}>
                    {greeting}
                  </h1>
                  {/* Only in the server's HTML and the render that hydrates it: a script React creates on the client never
                      runs and logs "Encountered a script tag", and those copies have the greeting already. */}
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
                  <ComposerBar className={cn("relative", ASK_AI_COMPOSER_LINE_PAD, ASK_AI_COMPOSER_SURFACE)}>
                    <textarea
                      ref={inputRef}
                      data-ask-ai-composer
                      value={typed}
                      onChange={(event) => {
                        writeAskAIEarlyText(event.currentTarget.value)
                        setTyped(event.currentTarget.value)
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" && !event.shiftKey) event.preventDefault()
                      }}
                      rows={1}
                      enterKeyHint="send"
                      aria-label={t("Ask Avana a question")}
                      placeholder={t("Ask Avana")}
                      data-testid="ask-ai-loading-input"
                      className={cn(
                        "h-9 min-h-9 w-full resize-none overflow-hidden whitespace-nowrap bg-transparent py-1.5 pl-11 pr-24 text-base leading-6 outline-none",
                        slow ? "placeholder:text-transparent" : ASK_AI_PLACEHOLDER_CLASS,
                      )}
                    />
                    {slow && !typed ? (
                      <span
                        data-testid="ask-ai-loading-connecting"
                        className="pointer-events-none absolute left-[3.4rem] top-1/2 -translate-y-1/2 text-base leading-6 text-[#8f8f8f] dark:text-[#8a8a8a]"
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
    </main>
  )
}
