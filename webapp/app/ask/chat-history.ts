const DEPTH = "avanaAskDepth"

export function askHistoryDepth(): number {
  const depth = (window.history.state as Record<string, unknown> | null)?.[DEPTH]
  return typeof depth === "number" && depth > 0 ? depth : 0
}

export function writeChatAddress(href: string, push: boolean): void {
  const depth = askHistoryDepth() + (push ? 1 : 0)
  if (push) window.history.pushState({ [DEPTH]: depth }, "", href)
  else window.history.replaceState(depth ? { [DEPTH]: depth } : null, "", href)
}
