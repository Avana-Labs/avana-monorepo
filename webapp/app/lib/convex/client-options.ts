/** Every browser Convex client's options. No "Leave site?" prompt: Convex's default warns while any request is in flight, and a Portfolio query that retries kept one in flight, so every navigation away asked (E2E). */
export const CONVEX_CLIENT_OPTIONS = { unsavedChangesWarning: false, initialAuthTokenReuse: true } as const
