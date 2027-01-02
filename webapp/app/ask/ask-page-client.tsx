"use client"

import dynamic from "next/dynamic"
import { useEffect } from "react"
import { useHydrated } from "@/app/lib/siwe/use-siwe-auth"
import { ASK_AI_ROOT_CLASS, AskAIMobileNotice } from "./components/ask-ai-frame"
import { AskAILoadingBody } from "./components/ask-ai-skeleton"
import { askAIKeyboardRootStyle, useAskAIKeyboardHeight } from "./components/ask-ai-phone-scroll"
import { AskAIConvexBoundary } from "./ask-ai-convex-boundary"

const loadAskAIPage = () => import("./ask-ai-page-client").then((mod) => mod.AskAIPageClient)
const AskAIPageClient = dynamic(loadAskAIPage, { ssr: false, loading: () => <AskAILoadingBody /> })

/** The original focused `/ask` chrome, now containing the assistant-ui runtime. */
export function AskPageClient() {
  // The assistant-ui thread runtime is client-only; rendering it during SSR causes a hydration mismatch.
  const hydrated = useHydrated()
  const keyboardHeight = useAskAIKeyboardHeight()

  // Load the assistant runtime alongside guest authentication, rather than parsing it in the entry bundle before the auth boundary can even mount.
  useEffect(() => {
    void loadAskAIPage().catch(() => undefined)
  }, [])

  // "/" focuses the composer when nothing is being typed. Escape is left to the menus, dialogs and panels that close on it; it never leaves Ask AI.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "/") return
      const target = event.target as HTMLElement | null
      if (target && (target.tagName === "TEXTAREA" || target.tagName === "INPUT" || target.isContentEditable)) return
      event.preventDefault()
      document.querySelector<HTMLTextAreaElement>("textarea[data-ask-ai-composer]")?.focus()
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [])

  return (
    <div
      className={ASK_AI_ROOT_CLASS}
      style={askAIKeyboardRootStyle(keyboardHeight)}
      data-ask-keyboard={keyboardHeight > 0 ? "" : undefined}
    >
      <AskAIMobileNotice />

      <AskAIConvexBoundary>
        {hydrated ? (
          <AskAIPageClient />
        ) : (
          <AskAILoadingBody />
        )}
      </AskAIConvexBoundary>
    </div>
  )
}
