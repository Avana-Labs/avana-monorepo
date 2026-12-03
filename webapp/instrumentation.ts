import type { Instrumentation } from "next"
import { isSentryEnabled } from "./app/lib/monitoring/sentry-enabled"

export async function register() {
  if (!isSentryEnabled()) return
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("./sentry.server.config")
  }

  if (process.env.NEXT_RUNTIME === "edge") {
    await import("./sentry.edge.config")
  }
}

export const onRequestError: Instrumentation.onRequestError = async (...args) => {
  if (!isSentryEnabled()) return
  const { captureRequestError } = await import("@sentry/nextjs")
  return captureRequestError(...args)
}
