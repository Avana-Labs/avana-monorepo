/**
 * The reasons a send fails with, in English: the failure notice translates them where it shows them, so each is a
 * locale key as written here.
 */
export const APPROVAL_REVERTED = "The approval reverted."
export const TRANSACTION_REVERTED = "The transaction reverted."
export const NO_TRANSACTION_RETURNED = "The wallet did not return the transaction."
/** A batch the wallet reports failed with no transaction of it on the chain. */
export const TRANSACTION_FAILED = "The transaction failed."
export const PLEDGE_REVERTED = "The pledge reverted."
/** A send the chain has not settled after a long wait: it can still land, so it is never called failed. */
export const STILL_PENDING = "Still pending. Check Activity for the result."
/** The same, when no hash is known yet: Activity cannot list it, the wallet can. */
export const STILL_PENDING_UNTRACKED = "Still pending. Your wallet shows the result when it lands."
/** The wallet cancelled the send, or sent another transaction in its place. */
export const SEND_CANCELLED = "Cancelled in your wallet."
/** The chain no longer knows the send and nothing holds its place: it will not land. */
export const SEND_NOT_FOUND = "Not found. Check your wallet."

const SEND_MESSAGES: ReadonlySet<string> = new Set([
  APPROVAL_REVERTED,
  TRANSACTION_REVERTED,
  NO_TRANSACTION_RETURNED,
  TRANSACTION_FAILED,
  PLEDGE_REVERTED,
  STILL_PENDING,
  STILL_PENDING_UNTRACKED,
  SEND_CANCELLED,
  SEND_NOT_FOUND,
])

const PENDING_MESSAGES: ReadonlySet<string> = new Set([STILL_PENDING, STILL_PENDING_UNTRACKED])

/** A send still unsettled after the whole wait, with its transaction's hash when the chain lists it. */
export class StillPendingError extends Error {
  constructor(readonly hash?: `0x${string}`) {
    super(hash ? STILL_PENDING : STILL_PENDING_UNTRACKED)
    this.name = "StillPendingError"
  }
}

/** Whether an error is a cancel in the wallet (a send's own, also rethrown as an Error). */
export function isSendCancelled(error: unknown): boolean {
  return error instanceof SendCancelledError || (error instanceof Error ? error.message : error) === SEND_CANCELLED
}

/** The send was cancelled or replaced in the wallet: the transaction that landed is not this one. */
export class SendCancelledError extends Error {
  constructor() {
    super(SEND_CANCELLED)
    this.name = "SendCancelledError"
  }
}

/** The send is gone: the chain dropped it and its nonce is free. */
export class SendNotFoundError extends Error {
  constructor() {
    super(SEND_NOT_FOUND)
    this.name = "SendNotFoundError"
  }
}

/** Under a "Still pending" title, the pending message without its first words. */
const PENDING_BODY: Readonly<Record<string, string>> = {
  [STILL_PENDING]: "Check Activity for the result.",
  [STILL_PENDING_UNTRACKED]: "Your wallet shows the result when it lands.",
}

export function pendingBody(message: string): string {
  return PENDING_BODY[message] ?? message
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
