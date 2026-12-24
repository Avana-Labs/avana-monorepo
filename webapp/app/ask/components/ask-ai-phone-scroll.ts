"use client"

import { useEffect, useSyncExternalStore } from "react"

/**
 * Ask AI's phone chat, as the Claude app sets it (F24, 23 Dec): a "Previous message" pill that steps back through the
 * questions, a round ↓ to the latest answer, and a thread that sits on the keyboard.
 */

/** Within this many pixels of the end, the thread counts as at the bottom (no ↓, new text keeps it there). */
export const ASK_AI_BOTTOM_SLACK = 80

/** A question this close under the top of the view is the one being read, not a previous one. */
const QUESTION_SLACK = 8

/** Room kept over a question the pill scrolls to, so it lands under the pill and the top's blur, not behind them. */
export const ASK_AI_QUESTION_GAP = 48

export function isAskAIThreadAtBottom(scrollHeight: number, scrollTop: number, clientHeight: number): boolean {
  return scrollHeight - scrollTop - clientHeight < ASK_AI_BOTTOM_SLACK
}

/**
 * Where "Previous message" scrolls to: the start of the nearest question above the top of the view (the one the answer
 * on screen belongs to); null when none is above. `questionTops` are offsets in the scroll content, in order.
 */
export function previousAskAIQuestionTop(questionTops: readonly number[], scrollTop: number): number | null {
  let target: number | null = null
  for (const top of questionTops) {
    // Where the pill would put this question (the content's start at most).
    const stop = Math.max(0, top - ASK_AI_QUESTION_GAP)
    if (stop < scrollTop - QUESTION_SLACK) target = stop
    else break
  }
  return target
}

/** The questions' offsets in the thread's scroll content (each question is marked `data-ask-ai-question`). */
export function askAIQuestionTops(viewport: HTMLElement): number[] {
  const base = viewport.getBoundingClientRect().top - viewport.scrollTop
  return Array.from(viewport.querySelectorAll<HTMLElement>("[data-ask-ai-question] > *"), (el) =>
    Math.round(el.getBoundingClientRect().top - base),
  )
}

/**
 * Whether a table sits under the "Previous message" pill (the view's top `ASK_AI_QUESTION_GAP` pixels): the pill hides
 * there, so it never covers a table's header or a row's figures (24 Dec QA).
 */
export function askAITableUnderPill(viewport: HTMLElement): boolean {
  const top = viewport.getBoundingClientRect().top
  return Array.from(viewport.querySelectorAll("table")).some((table) => {
    const box = table.getBoundingClientRect()
    return box.top < top + ASK_AI_QUESTION_GAP && box.bottom > top
  })
}

type VisualViewportLike ={ height: number; offsetTop: number; scale?: number }

/**
 * The visible screen's height while a phone keyboard covers the page's bottom, else 0. A phone keyboard shrinks the
 * visual viewport without resizing the page (iOS; Android's default too); a pinch zoom shrinks it as well, and is not
 * a keyboard. Under 60px is a browser bar sliding, not a keyboard.
 */
export function askAIKeyboardVisibleHeight(innerHeight: number, viewport: VisualViewportLike | null | undefined): number {
  if (!viewport) return 0
  if (viewport.scale !== undefined && Math.abs(viewport.scale - 1) > 0.01) return 0
  const covered = innerHeight - viewport.height - viewport.offsetTop
  return covered >= 60 ? Math.round(viewport.height) : 0
}

/** Phones and portrait tablets: the page under its own header (ASK_AI_ROOT_CLASS's `max-lg` height). */
const PHONE_QUERY = "(max-width: 1023.98px)"

function readKeyboardHeight(): number {
  if (typeof window === "undefined" || !window.matchMedia?.(PHONE_QUERY).matches) return 0
  return askAIKeyboardVisibleHeight(window.innerHeight, window.visualViewport)
}

function subscribeKeyboard(onChange: () => void): () => void {
  const viewport = window.visualViewport
  if (!viewport) return () => {}
  viewport.addEventListener("resize", onChange)
  viewport.addEventListener("scroll", onChange)
  return () => {
    viewport.removeEventListener("resize", onChange)
    viewport.removeEventListener("scroll", onChange)
  }
}

/**
 * The visible screen's height while the keyboard is up on a phone (0 otherwise). While it is up the page is kept at
 * the top: a phone scrolls the page to show the field, which pushed the header and the chat's top row off screen.
 */
export function useAskAIKeyboardHeight(): number {
  const height = useSyncExternalStore(subscribeKeyboard, readKeyboardHeight, () => 0)
  useEffect(() => {
    if (!height) return
    const pin = () => {
      if (window.scrollY !== 0) window.scrollTo(0, 0)
    }
    pin()
    const viewport = window.visualViewport
    viewport?.addEventListener("scroll", pin)
    window.addEventListener("scroll", pin)
    return () => {
      viewport?.removeEventListener("scroll", pin)
      window.removeEventListener("scroll", pin)
    }
  }, [height])
  return height
}

/** The /ask root's size while the keyboard is up: the visible screen less the 56px header (ASK_AI_ROOT_CLASS). */
export function askAIKeyboardRootStyle(height: number): { height: string; minHeight: number } | undefined {
  return height > 0 ? { height: `${height - 56}px`, minHeight: 0 } : undefined
}
