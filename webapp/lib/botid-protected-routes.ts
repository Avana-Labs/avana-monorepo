/** The two MUST match by path and method: a route that calls the server check without being listed here gets isBot: true for every visitor, because the browser never attaches BotID's headers to it. */
export const BOTID_PROTECTED_ROUTES = [
  { path: "/api/ask-ai/session", method: "POST" },
  // Wallet sign-in.
  { path: "/api/siwe/verify", method: "POST" },
  { path: "/api/faucet/grant", method: "POST" },
] as const

export type BotIdProtectedPath = (typeof BOTID_PROTECTED_ROUTES)[number]["path"]
