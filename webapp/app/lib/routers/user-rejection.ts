import { isSendCancelled } from "./send-messages"

/** A wallet's rejection, anywhere in the error's cause chain (EIP-1193 code 4001). */
export function isUserRejection(error: unknown): boolean {
  for (let e = error as { code?: unknown; name?: unknown; cause?: unknown } | undefined, depth = 0; e && depth < 8; depth++) {
    if (e.code === 4001 || e.name === "UserRejectedRequestError") return true
    e = e.cause as typeof e
  }
  return false
}

/**
 * A rejection in the wallet, or a cancel sent from it: both read as cancelled, never as an error. Also reads the
 * English reason a send recorded, so test it before the reason is translated.
 */
export function isWalletCancel(error: unknown): boolean {
  if (isUserRejection(error) || isSendCancelled(error)) return true
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : ""
  return /you rejected the transaction|user rejected|user denied|rejected the request|cancelled in wallet/i.test(message)
}
