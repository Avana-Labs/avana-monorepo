const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL
export const hasConvexClient = Boolean(convexUrl && /^https?:\/\//.test(convexUrl))
