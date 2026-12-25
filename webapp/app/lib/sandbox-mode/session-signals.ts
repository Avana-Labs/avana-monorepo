export const SANDBOX_SESSION_STORAGE_KEY = "avana.sandbox.session.v1"

/** Dispatched on window when the Sandbox engine fails to boot; the switch banner offers Retry. */
export const SANDBOX_FAILURE_EVENT = "avana:sandbox-failed"

export function hasSavedSandboxSession(): boolean {
  try {
    return window.sessionStorage.getItem(SANDBOX_SESSION_STORAGE_KEY) !== null
  } catch {
    return false
  }
}

export function reportSandboxFailure(error: unknown) {
  if (typeof window === "undefined") return
  console.error("Sandbox failed to start", error)
  window.dispatchEvent(new CustomEvent(SANDBOX_FAILURE_EVENT))
}
