/**
 * Every browser Convex client's options. No "Leave site?" prompt: Convex's default warns while any request is in
 * flight, and a Portfolio query that retries kept one in flight, so every navigation away asked (E2E, 8 Dec 2026).
 * Nothing the app sends is lost by leaving: transactions live in the wallet, settings save at once.
 *
 * The page's first access token is kept until shortly before it expires. By default the client asks for a second one as
 * soon as Convex accepts the first, and Convex then runs every signed-in query of the page again (S7-109).
 */
export const CONVEX_CLIENT_OPTIONS = { unsavedChangesWarning: false, initialAuthTokenReuse: true } as const
