/**
 * The routes Vercel BotID guards (instrumentation-client.ts attaches the check to them; each route's handler calls
 * `rejectBots`). The two MUST match by path and method: a route that calls the server check without being listed here
 * gets isBot: true for every visitor, because the browser never attaches BotID's headers to it.
 */
export const BOTID_PROTECTED_ROUTES = [
  // A new guest Ask AI session (the per-IP mint limiter stays as a high safety net).
  { path: "/api/ask-ai/session", method: "POST" },
  // Wallet sign-in.
  { path: "/api/siwe/verify", method: "POST" },
  // Test funds on the testnet.
  { path: "/api/faucet/grant", method: "POST" },
] as const

export type BotIdProtectedPath = (typeof BOTID_PROTECTED_ROUTES)[number]["path"]
