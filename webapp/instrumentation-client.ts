// Browser error reporting: the Sentry SDK, sending to Better Stack through the /monitoring tunnel.
// The added config here will be used whenever a user loads a page in their browser.
//
// The SDK itself is NOT imported here: a static import bundles ~63KB (gzipped) of Sentry into
// the framework chunk that must download and execute before React can hydrate. The actual
// `Sentry.init` (and its options) live in `app/lib/monitoring/sentry-client.ts` and run once
// the page is idle. Early errors are buffered and forwarded, so coverage is unchanged.

import {
  onRouterTransitionStart as forwardRouterTransitionStart,
  scheduleSentryLoad,
} from "@/app/lib/monitoring/sentry-client"

scheduleSentryLoad()

export const onRouterTransitionStart = forwardRouterTransitionStart
