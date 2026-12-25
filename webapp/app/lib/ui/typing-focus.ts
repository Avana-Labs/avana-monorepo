export function canFocusTypingOnOpen(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return true
  return window.matchMedia("(hover: hover) and (pointer: fine)").matches
}
