/**
 * Every browser Convex client's options. No "Leave site?" prompt: Convex's default warns while any request is in
 * flight, and a Portfolio query that retries kept one in flight, so every navigation away asked (E2E, 8 Dec 2026).
 * Nothing the app sends is lost by leaving: transactions live in the wallet, settings save at once.
 */
export const CONVEX_CLIENT_OPTIONS = { unsavedChangesWarning: false } as const
