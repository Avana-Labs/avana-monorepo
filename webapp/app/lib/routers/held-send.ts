import type { Hex } from "viem"

/**
 * A send still unsettled after the long wait while an action page follows it. The page shows it still pending with
 * Confirm locked, the wait goes on, and the receipt (or the failure) shows when it lands.
 */
export type HeldSend = { chainId?: number; hash?: Hex; batchId?: string; page?: string }

let followers = 0
let held: HeldSend | null = null
const listeners = new Set<() => void>()

function publish(next: HeldSend | null) {
  held = next
  for (const listener of [...listeners]) listener()
}

const currentPage = () => (typeof window === "undefined" ? undefined : window.location.pathname)

/** Runs an action's sends with the page following them: past the long wait they are held instead of thrown. */
export async function followSend<T>(work: () => Promise<T>): Promise<T> {
  followers += 1
  try {
    return await work()
  } finally {
    followers -= 1
    if (followers === 0 && held) publish(null)
  }
}

/** `followSend`, telling `onHeld` when its send is held (true) and when it goes on (false). */
export async function followSendShowing<T>(work: () => Promise<T>, onHeld: (isHeld: boolean) => void): Promise<T> {
  let shown = false
  const unsubscribe = subscribeHeldSend(() => {
    if (Boolean(held) === shown) return
    shown = !shown
    onHeld(shown)
  })
  try {
    return await followSend(work)
  } finally {
    unsubscribe()
  }
}

/**
 * A send past the long wait. True when a page follows it: it is held (shown still pending) and the caller keeps
 * waiting. False when nothing follows it: the caller says it is still pending instead.
 */
export function holdSend(next: Omit<HeldSend, "page">): boolean {
  if (followers === 0) return false
  const page = held?.page ?? currentPage()
  publish({ ...held, ...next, ...(page ? { page } : {}) })
  return true
}

/** The held send landed (or failed): the page goes on with it. */
export function releaseSend() {
  if (held) publish(null)
}

export function heldSend(): HeldSend | null {
  return held
}

/** The send held on `page`, or null. */
export function heldSendOn(page: string | undefined): HeldSend | null {
  return held && (!held.page || !page || held.page === page) ? held : null
}

export function subscribeHeldSend(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
