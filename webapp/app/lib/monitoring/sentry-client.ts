/** Lazy browser error reporting: the Sentry SDK, sending to Better Stack (which ingests Sentry events by DSN) through the same-origin tunnel at /monitoring (app/monitoring/route.ts). */
import { scheduleIdle } from "@/app/lib/web3/schedule-idle"
import { isSentryEnabled } from "@/app/lib/monitoring/sentry-enabled"
import { describeBlockedEval } from "@/app/lib/monitoring/csp-violation"
import { redactSentryEvent } from "@/app/lib/monitoring/sentry-redaction"

type SentryModule = typeof import("./sentry-sdk")

let modulePromise: Promise<SentryModule> | null = null
let loaded: SentryModule | null = null
const earlyErrors: unknown[] = []
/** The share of visits whose page loads are traced. */
const TRACED_VISITS = 0.1
let traced = false
let pageLoaded = false
const reportedCspSources = new Set<string>()

function onCspViolation(event: SecurityPolicyViolationEvent) {
  const context = describeBlockedEval(event)
  if (!context) return
  const key = JSON.stringify(context)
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
  reportEarlyErrors()
}

function onEarlyRejection(event: PromiseRejectionEvent) {
  earlyErrors.push(event.reason)
  reportEarlyErrors()
}

function reportEarlyErrors() {
  if (pageLoaded && earlyErrors.length > 0) void loadSentry().catch(() => undefined)
}

function loadSentry(): Promise<SentryModule> {
  if (modulePromise) return modulePromise
  modulePromise = import("./sentry-sdk").then((Sentry) => {
    const isProd = process.env.NODE_ENV === "production"
    Sentry.init({
      dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
      // Envelopes go to our own route, which forwards only to this DSN's host: same-origin for the CSP, and not dropped by ad-blockers that block error-reporting hosts.
      tunnel: "/monitoring",
      // Keep the SDK quiet there so expected Convex OCC/auth noise, Fast Refresh unhandledRejections and laptop test runs are not shipped to the shared Better Stack source as production errors.
      enabled: isSentryEnabled(),

      // Session Replay is intentionally NOT enabled. replayIntegration pulls in rrweb (~hundreds of KB).
      integrations: (defaults) => defaults.filter((integration) => integration.name !== "BrowserSession"),

      tracesSampleRate: isProd && traced ? 1 : 0,
      beforeSendTransaction: redactSentryEvent,

      ignoreErrors: [
        /^\[CONVEX M\(/,
        /REVISION_REQUIRED/,
        /UNAUTHENTICATED/,
      ],

      // Wallet browser extensions evaluate injected code against the page's CSP, which surfaces as an unhandled EvalError the app cannot fix: the bundle ships no eval, and allowing 'unsafe-eval' would defeat the policy.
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

/** Report an error now if the SDK is up, otherwise after it loads. */
export function captureException(error: unknown): Promise<string | undefined> {
  if (!isSentryEnabled()) return Promise.resolve(undefined)
  if (loaded) return Promise.resolve(loaded.captureException(error))
  return loadSentry()
    .then((Sentry) => Sentry.captureException(error))
    .catch(() => undefined)
}

export function onRouterTransitionStart(href: string, navigationType: string) {
  loaded?.captureRouterTransitionStart(href, navigationType)
}

export function scheduleSentryLoad() {
  if (typeof window === "undefined" || !isSentryEnabled()) return
  window.addEventListener("error", onEarlyError)
  window.addEventListener("unhandledrejection", onEarlyRejection)
  // Anonymous EvalError stacks omit the caller. The browser's CSP event provides its source location without allowing eval or suppressing the original error.
  window.addEventListener("securitypolicyviolation", onCspViolation)
  traced = Math.random() < TRACED_VISITS
  const start = () => {
    pageLoaded = true
    if (traced) scheduleIdle(() => void loadSentry().catch(() => undefined), 4000)
    else reportEarlyErrors()
  }
  if (document.readyState === "complete") start()
  else window.addEventListener("load", start, { once: true })
}
