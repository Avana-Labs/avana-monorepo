import { forwardEnvelope } from "@/app/lib/monitoring/error-tunnel"
import { isSentryEnabled } from "@/app/lib/monitoring/sentry-enabled"

/**
 * Browser error reports (Sentry SDK envelopes) arrive here and go on to Better Stack. Same-origin,
 * so the CSP needs no reporting host; proxy.ts skips this path. Off (404) where reporting is off.
 */
export async function POST(request: Request) {
  if (!isSentryEnabled()) return new Response(null, { status: 404 })
  return forwardEnvelope(request, process.env.NEXT_PUBLIC_SENTRY_DSN)
}
