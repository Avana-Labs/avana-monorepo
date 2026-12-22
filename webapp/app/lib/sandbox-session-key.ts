/** Where a tab keeps its Sandbox session (sessionStorage). Its own module so a page can ask "is there one?" cheaply. */
export const SANDBOX_SESSION_STORAGE_KEY = "avana.sandbox.session.v1"

/** True when this tab already holds a Sandbox session, so its figures are its own, not the starter wallet's. */
export function hasSandboxSession(): boolean {
  try {
    return window.sessionStorage.getItem(SANDBOX_SESSION_STORAGE_KEY) !== null
  } catch {
    return false
  }
}
