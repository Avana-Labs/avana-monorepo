"use client"

import { useSpeculativeLoading } from "@/app/lib/performance/speculative-loading"
import dynamic from "next/dynamic"
import { useCallback, useEffect } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { resolveAskAICloseHref } from "@/app/lib/ask-ai/navigation"
import { useHydrated } from "@/app/lib/siwe/use-siwe-auth"
import { ASK_AI_ROOT_CLASS, AskAIMobileNotice } from "./components/ask-ai-frame"
import { AskAILoadingBody } from "./components/ask-ai-skeleton"
import { askAIKeyboardRootStyle, useAskAIKeyboardHeight } from "./components/ask-ai-phone-scroll"
import { askHistoryDepth } from "./chat-history"
import { AskAIConvexBoundary } from "./ask-ai-convex-boundary"

const loadAskAIPage = () => import("./ask-ai-page-client").then((mod) => mod.AskAIPageClient)
const AskAIPageClient = dynamic(loadAskAIPage, { ssr: false, loading: AskAILoadingBody })

const OVERLAY_SELECTOR = '[role="dialog"], [role="alertdialog"], [role="menu"], [data-radix-popper-content-wrapper]'

/**
 * Whether an overlay is on screen. Visited pages stay in the document while hidden (display: none), so a dialog left
 * open on one of them was found by Esc here and /ask never closed.
 */
function overlayShown(element: Element) {
  if (typeof element.checkVisibility === "function") return element.checkVisibility()
  for (let node: Element | null = element; node; node = node.parentElement) {
    if (getComputedStyle(node).display === "none") return false
  }
  return true
}

/** The original focused `/ask` chrome, now containing the assistant-ui runtime. */
export function AskPageClient() {
  const router = useRouter()
  const allowPrefetch = useSpeculativeLoading()
  const searchParams = useSearchParams()
  // The assistant-ui thread runtime is client-only; rendering it during SSR causes a hydration
  // mismatch. Gate it on the hydration flag so the server and first client render agree (no thread),
  // then mount it after hydration.
  const hydrated = useHydrated()
  // A phone's keyboard up: the page takes the visible screen, so the input sits on the keyboard and the header stays.
  const keyboardHeight = useAskAIKeyboardHeight()

  // Load the assistant runtime alongside guest authentication, rather than
  // parsing it in the entry bundle before the auth boundary can even mount.
  useEffect(() => {
    void loadAskAIPage().catch(() => undefined)
  }, [])

  const handleClose = useCallback(() => {
    const returnHref = resolveAskAICloseHref(searchParams.get("return"))
    // Past every chat view opened here, to the page Ask AI was opened from.
    const leaveChats = () => {
      const views = askHistoryDepth()
      if (views) window.history.go(-(views + 1))
      else router.back()
    }
    // Soft dismiss: prefer history back when Ask was pushed on top of the return
    // page so Next can restore the prior tree instead of cold-remounting it.
    if (typeof window !== "undefined" && window.history.length > 1) {
      const returnPath = returnHref.split("?")[0] ?? returnHref
      const openedFrom = sessionStorage.getItem("avana:ask-ai-opened-from")
      const openedFromReturn = openedFrom !== null && openedFrom === searchParams.get("return")
      if (openedFromReturn) {
        sessionStorage.removeItem("avana:ask-ai-opened-from")
        leaveChats()
        return
      }
      // Fallback when the marker is missing but the referrer path still matches.
      if (document.referrer) {
        try {
          const ref = new URL(document.referrer)
          if (ref.origin === window.location.origin && ref.pathname === returnPath) {
            leaveChats()
            return
          }
        } catch {
          // ignore invalid referrer
        }
      }
    }
    router.push(returnHref)
  }, [router, searchParams])

  useEffect(() => {
    if (allowPrefetch) router.prefetch(resolveAskAICloseHref(searchParams.get("return")), { kind: "full" })
  }, [allowPrefetch, router, searchParams])

  // Keyboard shortcuts: Esc closes /ask, "/" focuses the composer — but only when
  // the user is not already typing in a field, so a draft is never lost.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      const typing =
        !!target && (target.tagName === "TEXTAREA" || target.tagName === "INPUT" || target.isContentEditable)
      // A dialog, sheet or popover owns Esc while it is open; only an idle page closes /ask.
      const overlayOpen =
        event.defaultPrevented || Array.from(document.querySelectorAll(OVERLAY_SELECTOR)).some(overlayShown)
      if (event.key === "Escape" && !typing && !overlayOpen) {
        event.preventDefault()
        handleClose()
      } else if (event.key === "/" && !typing) {
        event.preventDefault()
        document.querySelector<HTMLTextAreaElement>("textarea[data-ask-ai-composer]")?.focus()
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [handleClose])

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
