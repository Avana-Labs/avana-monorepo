/**
 * Whether opening a panel may put the caret in its field. With a mouse it may: typing starts at once. On a touch
 * screen focusing a field raises the keyboard, which pushes the panel up over what the visitor came to see, so the
 * field waits for their own tap (Josue, 23 Dec: Search raised the keyboard the moment it opened).
 */
export function canFocusTypingOnOpen(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return true
  return window.matchMedia("(hover: hover) and (pointer: fine)").matches
}
