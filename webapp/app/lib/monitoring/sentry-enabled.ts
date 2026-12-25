export function isSentryEnabled() {
  return process.env.NODE_ENV === "production" && process.env.NEXT_PUBLIC_AVANA_SENTRY_DEPLOYED === "1"
}
