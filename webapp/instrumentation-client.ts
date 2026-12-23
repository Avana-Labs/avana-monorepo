// Browser error reporting: the Sentry SDK, sending to Better Stack through the /monitoring tunnel.
// The added config here will be used whenever a user loads a page in their browser.
//
// The SDK itself is NOT imported here: a static import bundles ~63KB (gzipped) of Sentry into
// the framework chunk that must download and execute before React can hydrate. The actual
// `Sentry.init` (and its options) live in `app/lib/monitoring/sentry-client.ts` and run once
// the page is idle. Early errors are buffered and forwarded, so coverage is unchanged.

import { initBotId } from "botid/client/core"
import { BOTID_PROTECTED_ROUTES } from "@/lib/botid-protected-routes"
import {
  onRouterTransitionStart as forwardRouterTransitionStart,
  scheduleSentryLoad,
} from "@/app/lib/monitoring/sentry-client"

// zod tests for `eval` once per page to compile its parsers. Our CSP refuses it, so every page raised a blocked-eval issue
// and posted it to /monitoring as an error (S7-108, S7-109). Set here, before any page code builds a schema.
;(globalThis as { __zod_globalConfig?: { jitless?: boolean } }).__zod_globalConfig ??= { jitless: true }

scheduleSentryLoad()

// Vercel BotID: an invisible check (no puzzle) on the routes in BOTID_PROTECTED_ROUTES, whose handlers ask BotID
// before acting. Only on a Vercel build: elsewhere BotID's script is not served, so a guarded request would fail.
// BotID's own client does nothing under `next dev`.
if (process.env.NEXT_PUBLIC_AVANA_HOSTED_BUILD === "1") {
  initBotId({ protect: BOTID_PROTECTED_ROUTES.map((route) => ({ ...route })) })
}

export const onRouterTransitionStart = forwardRouterTransitionStart
