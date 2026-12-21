/**
 * Lazy browser error reporting: the Sentry SDK, sending to Better Stack (which ingests Sentry
 * events by DSN) through the same-origin tunnel at /monitoring (app/monitoring/route.ts). The SDK
 * is tens of KB gzipped; a static import puts download, parse and `init()` on every page's
 * critical path ahead of hydration, so it loads on idle after `load` instead, and not at all when
 * reporting is off (local builds). Errors thrown in the gap are buffered by two plain listeners
 * and replayed once `init` completes.
 */
import { scheduleIdle } from "@/app/lib/web3/schedule-idle"
import { isSentryEnabled } from "@/app/lib/monitoring/sentry-enabled"
import { describeBlockedEval } from "@/app/lib/monitoring/csp-violation"
import { redactSentryEvent } from "@/app/lib/monitoring/sentry-redaction"

type SentryModule = typeof import("./sentry-sdk")

let modulePromise: Promise<SentryModule> | null = null
let loaded: SentryModule | null = null
const earlyErrors: unknown[] = []
const reportedCspSources = new Set<string>()

function onCspViolation(event: SecurityPolicyViolationEvent) {
  const context = describeBlockedEval(event)
  if (!context) return
  const key = JSON.stringify(context)
  // Browser extensions may repeatedly evaluate code; bound diagnostics per page load.
  if (reportedCspSources.has(key) || reportedCspSources.size >= 5) return
  reportedCspSources.add(key)
  void loadSentry()
    .then((Sentry) => {
      Sentry.captureEvent({
        message: "CSP blocked JavaScript evaluation",
        level: "error",
        contexts: { csp: context },
        fingerprint: ["csp-blocked-eval", context.source_file],
      })
    })
    .catch(() => undefined)
}

function onEarlyError(event: ErrorEvent) {
  earlyErrors.push(event.error ?? new Error(event.message))
}

function onEarlyRejection(event: PromiseRejectionEvent) {
  earlyErrors.push(event.reason)
}

function loadSentry(): Promise<SentryModule> {
  if (modulePromise) return modulePromise
  modulePromise = import("./sentry-sdk").then((Sentry) => {
    const isProd = process.env.NODE_ENV === "production"
    Sentry.init({
      dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
      // Envelopes go to our own route, which forwards only to this DSN's host: same-origin for the
      // CSP, and not dropped by ad-blockers that block error-reporting hosts.
      tunnel: "/monitoring",
      // Local `npm run dev` and a local `next start` still have a DSN in `.env.local`. Keep the SDK
      // quiet there so expected Convex OCC/auth noise, Fast Refresh unhandledRejections and laptop
      // test runs are not shipped to the shared Better Stack source as production errors.
      enabled: isSentryEnabled(),

      // Session Replay is intentionally NOT enabled. replayIntegration pulls in rrweb (~hundreds
      // of KB). Error + performance reporting is unaffected. If replay is ever needed again,
      // load it as a separate bundle (with a CSP script-src allowance).
      // BrowserSession is dropped: it posts a "session" to /monitoring on every page and every
      // navigation, errors or not, and nothing reads release health in Better Stack (S7-109).
      integrations: (defaults) => defaults.filter((integration) => integration.name !== "BrowserSession"),

      // Sampled at 10% in production to bound trace volume; raise locally if needed.
      tracesSampleRate: isProd ? 0.1 : 0,
      beforeSendTransaction: redactSentryEvent,

      ignoreErrors: [
        // Convex client surfaces thrown mutation guards as opaque "Server Error" strings.
        /^\[CONVEX M\(/,
        /REVISION_REQUIRED/,
        /UNAUTHENTICATED/,
      ],

      // Wallet browser extensions evaluate injected code against the page's CSP, which surfaces
      // as an unhandled EvalError the app cannot fix: the bundle ships no eval, and allowing
      // 'unsafe-eval' would defeat the policy. Drop that rejection here. A genuine app-origin
      // eval block is still reported by the securitypolicyviolation listener with a usable
      // source location, so nothing actionable is suppressed.
      beforeSend(event) {
        const blockedEval = event.exception?.values?.some(
          (value) =>
            value.type === "EvalError" &&
            typeof value.value === "string" &&
            value.value.includes("'unsafe-eval' is not an allowed source"),
        )
        return blockedEval ? null : redactSentryEvent(event)
      },
    })
    window.removeEventListener("error", onEarlyError)
    window.removeEventListener("unhandledrejection", onEarlyRejection)
    if (isProd) {
      for (const error of earlyErrors.splice(0)) Sentry.captureException(error)
    } else {
      earlyErrors.length = 0
    }
    loaded = Sentry
    return Sentry
  })
  return modulePromise
}

/**
 * Report an error now if the SDK is up, otherwise after it loads. Never throws. Resolves to the
 * event id (undefined when reporting is off or the SDK failed to load).
 */
export function captureException(error: unknown): Promise<string | undefined> {
  if (!isSentryEnabled()) return Promise.resolve(undefined)
  if (loaded) return Promise.resolve(loaded.captureException(error))
  return loadSentry()
    .then((Sentry) => Sentry.captureException(error))
    .catch(() => undefined)
}

/** Forwarded from `instrumentation-client.ts` so App Router navigations still become spans. */
export function onRouterTransitionStart(href: string, navigationType: string) {
  loaded?.captureRouterTransitionStart(href, navigationType)
}

/** Call once at startup: buffer early errors, then load the SDK off the critical path. */
export function scheduleSentryLoad() {
  if (typeof window === "undefined" || !isSentryEnabled()) return
  window.addEventListener("error", onEarlyError)
  window.addEventListener("unhandledrejection", onEarlyRejection)
  // Anonymous EvalError stacks omit the caller. The browser's CSP event provides
  // its source location without allowing eval or suppressing the original error.
  window.addEventListener("securitypolicyviolation", onCspViolation)
  const start = () => scheduleIdle(() => void loadSentry().catch(() => undefined), 4000)
  if (document.readyState === "complete") start()
  else window.addEventListener("load", start, { once: true })
}
