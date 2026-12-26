/**
 * The reasons a send fails with, in English: the failure notice translates them where it shows them, so each is a
 * locale key as written here.
 */
export const APPROVAL_REVERTED = "The approval reverted."
export const TRANSACTION_REVERTED = "The transaction reverted."
export const NO_TRANSACTION_RETURNED = "The wallet did not return the transaction."
export const PLEDGE_REVERTED = "The pledge reverted."
/** A send the chain has not settled after a long wait: it can still land, so it is never called failed. */
export const STILL_PENDING = "Still pending. Check Activity for the result."
/** The same, when no hash is known yet: Activity cannot list it, the wallet can. */
export const STILL_PENDING_UNTRACKED = "Still pending. Your wallet shows the result when it lands."

const SEND_MESSAGES: ReadonlySet<string> = new Set([
  APPROVAL_REVERTED,
  TRANSACTION_REVERTED,
  NO_TRANSACTION_RETURNED,
  PLEDGE_REVERTED,
  STILL_PENDING,
  STILL_PENDING_UNTRACKED,
])

const PENDING_MESSAGES: ReadonlySet<string> = new Set([STILL_PENDING, STILL_PENDING_UNTRACKED])

/** A send still unsettled after the whole wait, with its transaction's hash when the chain lists it. */
export class StillPendingError extends Error {
  constructor(readonly hash?: `0x${string}`) {
    super(hash ? STILL_PENDING : STILL_PENDING_UNTRACKED)
    this.name = "StillPendingError"
  }
}

/** A send's own failure reason, already the user's words. */
export function isSendMessage(message: string): boolean {
  return SEND_MESSAGES.has(message)
}

/** The send message an error carries, or null. */
export function sendMessageOf(error: unknown): string | null {
  return error instanceof Error && SEND_MESSAGES.has(error.message) ? error.message : null
}

/** Whether an error is a send still in flight: never a failure. A send's own message survives a rethrow as an Error. */
export function isStillPending(error: unknown): boolean {
  return error instanceof StillPendingError || (error instanceof Error && PENDING_MESSAGES.has(error.message))
}

/** Whether a send's reason (in English, as the send gave it) says it is still in flight. */
export function isPendingReason(reason: string | null | undefined): boolean {
  return Boolean(reason && PENDING_MESSAGES.has(reason))
}
