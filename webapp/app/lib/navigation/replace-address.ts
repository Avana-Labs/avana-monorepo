/**
 * Changes the address in place: no history entry, no server request, no scroll. The current `history.state` is never
 * passed along: Next takes a state carrying its own mark for one of its own writes, and `useSearchParams` then keeps
 * the old query (Next copies its mark into the new state itself).
 */
export function replaceAddress(url: URL | string): void {
  window.history.replaceState(null, "", url)
}
