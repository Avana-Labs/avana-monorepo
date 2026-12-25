"use client"

import { useEffect, useState, useSyncExternalStore, type ComponentType, type ReactNode } from "react"
import { Skeleton } from "@/components/ui/skeleton"

/**
 * A part of an answer whose code is not in the Ask AI page's first load. Unlike next/dynamic it draws at once when its
 * code is already here, so a part fetched ahead (`preload`) never shows its placeholder. Code that cannot be fetched
 * throws to the page's error view, whose Retry reloads it.
 */
function lazyPart<Props extends object>(load: () => Promise<ComponentType<Props>>, placeholder: ReactNode = null) {
  let part: ComponentType<Props> | null = null
  let running: Promise<void> | null = null
  const listeners = new Set<() => void>()
  const fetchPart = () =>
    (running ??= load().then(
      (loaded) => {
        part = loaded
        for (const listener of listeners) listener()
      },
      (error: unknown) => {
        // The next part that needs it asks again.
        running = null
        throw error
      },
    ))
  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => void listeners.delete(listener)
  }
  const usePart = () =>
    useSyncExternalStore(
      subscribe,
      () => part,
      () => null,
    )
  function LazyPart(props: Props) {
    const Part = usePart()
    const [failure, setFailure] = useState<unknown>(null)
    useEffect(() => {
      let here = true
      fetchPart().catch((error: unknown) => here && setFailure(error ?? new Error("Could not load")))
      return () => {
        here = false
      }
    }, [])
    if (Part) return <Part {...props} />
    if (failure) throw failure
    return placeholder
  }
  return { Part: LazyPart, preload: () => fetchPart().catch(() => undefined), useReady: () => usePart() !== null }
}

const FORM_PLACEHOLDER = <Skeleton className="h-[300px] w-full rounded-radius-xl" />

const action = lazyPart(() => import("@/app/components/action-page/action-page-client").then((mod) => mod.ActionPageClient), FORM_PLACEHOLDER)
const swap = lazyPart(() => import("@/app/swap/swap-page-client").then((mod) => mod.SwapPageClient), FORM_PLACEHOLDER)
const umbrella = lazyPart(() => import("@/app/umbrella/umbrella-stake-card").then((mod) => mod.UmbrellaStakeCard), FORM_PLACEHOLDER)
const runCards = lazyPart(() => import("./ask-ai-run-cards").then((mod) => mod.AskAiRunCards))
const markdown = lazyPart(() =>
  import("./ask-ai-markdown").then(
    (mod) => mod.AskAIMarkdown as ComponentType<{ text: string; fade?: boolean }>,
    // An answer is read as plain text rather than not at all.
    () => PlainAnswer,
  ),
)

function PlainAnswer({ text }: { text: string; fade?: boolean }) {
  return <div className="aui-md whitespace-pre-wrap break-words">{text}</div>
}

export const LazyActionPageClient = action.Part
export const LazySwapPageClient = swap.Part
export const LazyUmbrellaStakeCard = umbrella.Part
export const LazyAskAiRunCards = runCards.Part
export const LazyAskAIMarkdown = markdown.Part
/** Whether an answer's text can be drawn: a chat being opened keeps its skeleton until then. */
export const useAskAIMarkdownReady = markdown.useReady
export const preloadAskAIMarkdown = markdown.preload

/** The three action forms: fetched with a card, before its button opens one. */
export const preloadAskAIActionForms = async () => {
  await Promise.all([action.preload(), swap.preload(), umbrella.preload()])
}

/** Everything an answer may draw, fetched while the question is being answered. */
export const preloadAskAIAnswerParts = async () => {
  await Promise.all([preloadAskAIMarkdown(), preloadAskAIActionForms(), runCards.preload()])
}
