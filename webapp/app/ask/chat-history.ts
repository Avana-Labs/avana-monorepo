/**
 * How many chat views Ask AI has pushed on this tab's history since /ask opened, kept on each entry's own state: Back
 * walks the views, and closing Ask AI steps over all of them.
 */
const DEPTH = "avanaAskDepth"

export function askHistoryDepth(): number {
  const depth = (window.history.state as Record<string, unknown> | null)?.[DEPTH]
  return typeof depth === "number" && depth > 0 ? depth : 0
}

/** Writes the open chat's address: a new entry when the person moved to another view, else the current one. */
export function writeChatAddress(href: string, push: boolean): void {
  const depth = askHistoryDepth() + (push ? 1 : 0)
  if (push) window.history.pushState({ [DEPTH]: depth }, "", href)
  else window.history.replaceState(depth ? { [DEPTH]: depth } : null, "", href)
}
