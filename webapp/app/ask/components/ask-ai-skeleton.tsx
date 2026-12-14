"use client"

import { Skeleton } from "@/components/ui/skeleton"
import { ASK_AI_MAIN_CLASS } from "./ask-ai-frame"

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

// The initial Ask AI load draws nothing but the page's empty main: it is blank until the real
// empty view lands, rather than a large skeleton of a page with no information yet. Its main is the
// page's (ASK_AI_MAIN_CLASS), so nothing moves when the page replaces it.
export function AskAILoadingBody() {
  return <main data-testid="ask-ai-loading-body" aria-label="Loading Ask AI" aria-busy className={ASK_AI_MAIN_CLASS} />
}
