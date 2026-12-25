/** Where a tab keeps its Sandbox session (sessionStorage). Its own module so a page can ask "is there one?" cheaply. */
export const SANDBOX_SESSION_STORAGE_KEY = "avana.sandbox.session.v1"

/**
 * The Sandbox wallet's per-position alert levels (Things to watch's chips), kept beside its session so they live and
 * end with that wallet: a new tab or a reset starts a fresh wallet with none (use-notification-feed.ts).
 */
export const SANDBOX_POSITION_ALERTS_KEY = "avana.sandbox.position-alerts.v1"

/** True when this tab already holds a Sandbox session, so its figures are its own, not the starter wallet's. */
export function hasSandboxSession(): boolean {
  try {
    return window.sessionStorage.getItem(SANDBOX_SESSION_STORAGE_KEY) !== null
  } catch {
    return false
  }
}
