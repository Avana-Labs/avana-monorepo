import type { CSSProperties, ReactNode } from "react"
import styles from "./ask-ai-enter.module.css"

/** The class a card takes to arrive with a fade and rise. */
export const ASK_AI_ENTER_CLASS = styles.enter

/** Cards arriving together come in one after another, this far apart, up to a short cap. */
const STAGGER_MS = 90
const LONGEST_STAGGER = 4

export const askAIEnterDelay = (order: number): number => Math.min(Math.max(0, order), LONGEST_STAGGER) * STAGGER_MS

/** Each part's key by its kind and place among parts of that kind, so a part that lands ahead of another never draws that one again. */
export function askAIPartKeys(parts: readonly { type: string; name?: string }[]): string[] {
  const counts = new Map<string, number>()
  return parts.map((part) => {
    const kind = part.type === "data" ? `data-${part.name}` : part.type
    const count = counts.get(kind) ?? 0
    counts.set(kind, count + 1)
    return `${kind}-${count}`
  })
}

/** A card in a reply being written arrives gently; one in a reply already written shows as it is. */
export function AskAIEnter({ live, order = 0, children }: { live: boolean; order?: number; children: ReactNode }) {
  if (!live) return <>{children}</>
  return (
    <div
      className={`${ASK_AI_ENTER_CLASS} flex flex-col gap-4`}
      style={{ "--ask-enter-delay": `${askAIEnterDelay(order)}ms` } as CSSProperties}
      data-testid="ask-ai-enter"
    >
      {children}
    </div>
  )
}
