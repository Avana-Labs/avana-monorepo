/** A wallet's rejection, anywhere in the error's cause chain (EIP-1193 code 4001). */
export function isUserRejection(error: unknown): boolean {
  for (let e = error as { code?: unknown; name?: unknown; cause?: unknown } | undefined, depth = 0; e && depth < 8; depth++) {
    if (e.code === 4001 || e.name === "UserRejectedRequestError") return true
    e = e.cause as typeof e
  }
  return false
}
