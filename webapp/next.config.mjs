import path from "node:path"
import process from "node:process"
import { URL } from "node:url"
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import bundleAnalyzer from "@next/bundle-analyzer"
import { withSentryConfig } from "@sentry/nextjs"
import { sentryDeploymentFlag } from "./app/lib/monitoring/sentry-deployment-flag.mjs"
import { assertBrowserRpc } from "./app/lib/web3/browser-rpc-guard.mjs"

const isDev = process.env.NODE_ENV === "development"

// Settings shows "v{version} · {commit}": the package version, and the deployment's commit (Vercel) or the
// checkout's (a local build); empty when neither is known.
const appVersion = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")).version ?? ""
function buildCommit() {
  if (process.env.VERCEL_GIT_COMMIT_SHA) return process.env.VERCEL_GIT_COMMIT_SHA.slice(0, 7)
  try {
    return execFileSync("git", ["rev-parse", "--short=7", "HEAD"], { encoding: "utf8" }).trim()
  } catch {
    return ""
  }
}

// NEXT_PUBLIC_RPC_* ship in the page code: a browser URL that carries the services' provider key stops the build.
assertBrowserRpc(process.env)

// Opt-in bundle analysis: `npm run analyze` (ANALYZE=1) opens the treemap after a build so the
// first-load JS impact of optimizePackageImports / demand-loading changes is measurable.
const withBundleAnalyzer = bundleAnalyzer({ enabled: process.env.ANALYZE === "1" })

// NOTE: Content-Security-Policy is set per-request in proxy.ts so it can carry a nonce and
// drop `script-src 'unsafe-inline'` in production. The remaining static security headers stay here.
export const IMMUTABLE_CACHE_HEADER = { key: "Cache-Control", value: "public, max-age=31536000, immutable" }
export const IMMUTABLE_ICON_SOURCES = ["/asset-icons/:path*", "/stock-Icons/:path*"]
export const SHELL_ASSET_CACHE_HEADER = { key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" }
export const SHELL_ASSET_SOURCES = ["/manifest.webmanifest", "/favicon.svg"]

const securityHeaders = [
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains; preload",
  },
  {
    key: "X-Frame-Options",
    value: "DENY",
  },
  {
    key: "Referrer-Policy",
    value: "strict-origin-when-cross-origin",
  },
  {
    // Wallet flows (Coinbase Smart Wallet, WalletConnect, social logins) open auth
    // popups and post back via window.opener. "same-origin-allow-popups" keeps the
    // opener reference reachable for those popups while still isolating cross-origin
    // documents — a stricter "same-origin" would null window.opener and break them.
    key: "Cross-Origin-Opener-Policy",
    value: "same-origin-allow-popups",
  },
  {
    key: "Permissions-Policy",
    value:
      "accelerometer=(), autoplay=(), camera=(), display-capture=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(self), midi=(), payment=(), publickey-credentials-get=(), usb=()",
  },
  {
    key: "X-Content-Type-Options",
    value: "nosniff",
  },
]

/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  // Cache Components: data is uncached unless a scope opts in with "use cache". Pages still render
  // per request (the nonce CSP rules out static shells; see `instant` in app/layout.tsx), so
  // partial prefetching stays off: it would prefetch an empty shell.
  cacheComponents: true,
  // Inlined for server, edge and client: errors are reported (to Better Stack) only from a Vercel deployment.
  env: {
    NEXT_PUBLIC_AVANA_SENTRY_DEPLOYED: sentryDeploymentFlag(process.env),
    // Hosted (Vercel) builds list Ethereum Sepolia and Sandbox; developer builds add Anvil.
    NEXT_PUBLIC_AVANA_HOSTED_BUILD: process.env.VERCEL ? "1" : "",
    NEXT_PUBLIC_AVANA_APP_VERSION: appVersion,
    NEXT_PUBLIC_AVANA_COMMIT: buildCommit(),
  },
  typescript: {
    // Skipped on every Vercel build: the type check ran the production build out of memory (SIGKILL), and CI
    // (services.yml) already runs `tsc --noEmit` on every pull request that changes webapp/ before it reaches main.
    ignoreBuildErrors: !!process.env.VERCEL,
  },
  // Playwright and local mobile-device testing use the loopback host while the
  // dev server may bind as localhost. Next otherwise blocks the client chunks/HMR
  // request and leaves client-only session hydration at its server skeleton.
  allowedDevOrigins: isDev ? ["127.0.0.1"] : undefined,
  experimental: {
    // Every page renders per request (the CSP nonce, app/layout.tsx), so the dev overlay's instant-navigation
    // insights would flag each `connection()` on a client navigation. Validate only segments that export `instant`.
    // Development only; the build is unaffected.
    instantInsights: { validationLevel: "manual-warning" },
    // Reuse a visited page for 5 minutes on a client navigation instead of a fresh server render (the default is 0s;
    // at 30s a page visited a minute ago waited ~250ms for the server again). Markets and positions stay live: the
    // page's Convex subscriptions update it right after. No server render reads the wallet session; the network
    // switch, the one cookie it does read, clears this cache with router.refresh().
    staleTimes: { dynamic: 300 },
    // NOT inlining CSS: with `inlineCss: true` the ~127KB global stylesheet was embedded
    // three times in every HTML document (once as <style>, twice inside the RSC payload),
    // turning a ~20KB page into a 450KB one that the browser must download and parse before
    // hydration. A single cached <link> stylesheet is cheaper on every visit after the first
    // and removes ~60KB (gzipped) from the critical path on the first.
    inlineCss: false,
    // Tree-shake heavy barrel packages so a 2-icon import doesn't pull the whole library.
    // @fluentui/react-icons especially ships thousands of icons behind one barrel.
    optimizePackageImports: ["framer-motion", "@hugeicons/react", "@hugeicons/core-free-icons"],
    // A lazily loaded part asks only for the code the page does not have yet. Without this each lazy part came as a
    // merged file with its own copy of what was already loaded: on Portfolio 633 copies, 942 KB (160 KB gzip) of the
    // 3,461 KB the page downloads (run-7 preview 45a1bb49, 21 Dec 2026).
    turbopackChunking: { generateComponentChunks: true },
  },
  async redirects() {
    return [
      // The Portfolio redesign was reviewed at /portfolio-2 and is now the Portfolio itself. Temporary, so no browser
      // keeps the redirect if the address is ever reused. Guarded by the portfolio-routing e2e smoke.
      { source: "/portfolio-2", destination: "/portfolio", permanent: false },
      { source: "/portfolio-2/:path*", destination: "/portfolio/:path*", permanent: false },
      // The Audits & Proofs page was retired. Old links and search results land on the contract addresses on the
      // docs site, which the footer and the More menu link to.
      { source: "/audits", destination: "https://www.avana.cc/developers/reference/addresses", permanent: true },
      // Earn lives at /earn and its asset pages at /earn/assets/<id>, as Borrow's are at /borrow/assets/<id> (Josue,
      // 22 Dec 2026: "/hub is just confusing"). The old addresses (/lend, /lend/markets/<id>, /hub, /hub/assets/<id>:
      // shared links, search results, notifications already sent) keep working, query string included. A Borrow
      // market is a collateral at /borrow/collateral/<id>. Withdraw is the common word for taking collateral back,
      // which the borrow actions call Remove.
      { source: "/lend", destination: "/earn", permanent: true },
      { source: "/lend/markets/:path*", destination: "/earn/assets/:path*", permanent: true },
      { source: "/lend/assets/:path*", destination: "/earn/assets/:path*", permanent: true },
      { source: "/hub", destination: "/earn", permanent: true },
      { source: "/hub/assets", destination: "/earn", permanent: true },
      { source: "/hub/assets/:path*", destination: "/earn/assets/:path*", permanent: true },
      { source: "/earn/assets", destination: "/earn", permanent: false },
      { source: "/borrow/markets/:path*", destination: "/borrow/collateral/:path*", permanent: true },
      { source: "/actions/borrow/withdraw", destination: "/actions/borrow/remove", permanent: false },
      // The full Activity page and its receipts live at /activity (Josue, 22 Dec 2026). The old /transactions addresses
      // (receipt links in sent notifications) and the usual guesses land there; the Rewards page's old History tab is
      // Activity's Rewards tab now.
      { source: "/transactions", destination: "/activity", permanent: true },
      { source: "/transactions/:hash", destination: "/activity/:hash", permanent: true },
      { source: "/portfolio/activity", destination: "/activity", permanent: false },
      {
        source: "/rewards",
        has: [{ type: "query", key: "tab", value: "history" }],
        destination: "/activity?tab=rewards",
        permanent: false,
      },
      // Multiply was renamed Loop and its pages are gone. A market keeps its id; an id from before the debt was part
      // of it ("eth-gho") is moved to today's ("eth-gho--gho") by the Loop page itself.
      { source: "/multiply", destination: "/loop", permanent: true },
      { source: "/multiply/markets/:marketId", destination: "/loop/markets/:marketId", permanent: true },
      { source: "/multiply/:path*", destination: "/loop", permanent: true },
      // The nav says Trade (S7-49); swaps are on the home page.
      { source: "/trade", destination: "/", permanent: false },
    ]
  },
  async rewrites() {
    return [
      // SIWE → JWT bridge: Convex fetches the OIDC discovery doc + JWKS at these
      // well-known paths to verify the app's JWTs. Served by /api route handlers.
      { source: "/.well-known/openid-configuration", destination: "/api/siwe/openid-configuration" },
      { source: "/.well-known/jwks.json", destination: "/api/siwe/jwks" },
      // The old Portfolio's address serves the Portfolio. A rewrite, not a redirect: browsers may still hold the old
      // permanent /portfolio → /dashboard redirect, and a redirect back would loop. The page keeps /dashboard as its
      // pathname, so the pathname-keyed lists (route access, session scope, nav, loading shell) name it beside /portfolio.
      { source: "/dashboard", destination: "/portfolio" },
    ]
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders,
      },
      // Token icons never change in place: a changed icon bumps LOCAL_ICON_VERSION (its `?v=` query),
      // so browsers and the CDN keep them for a year without revalidating.
      ...IMMUTABLE_ICON_SOURCES.map((source) => ({ source, headers: [IMMUTABLE_CACHE_HEADER] })),
      // The web manifest and favicon change rarely: a day in the browser, so no page asks for them again (a 304
      // round trip on every load before).
      ...SHELL_ASSET_SOURCES.map((source) => ({ source, headers: [SHELL_ASSET_CACHE_HEADER] })),
    ]
  },
  distDir: process.env.AVANA_NEXT_DIST_DIR || ".next",
  // Local perf builds (`AVANA_PERF_SOURCEMAPS=1`) emit browser source maps so chunk
  // fingerprinting names real modules instead of minified guesswork. Production
  // deploys leave this off (the Sentry build plugin uploads maps to Better Stack separately).
  productionBrowserSourceMaps: process.env.AVANA_PERF_SOURCEMAPS === "1",
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "cryptologos.cc" },
      { protocol: "https", hostname: "token-logos.family.co" },
      { protocol: "https", hostname: "raw.githubusercontent.com" },
      { protocol: "https", hostname: "cdn.prod.website-files.com" },
      { protocol: "https", hostname: "avatars.githubusercontent.com" },
    ],
  },
  // The monorepo root: webapp/ imports the Convex API and Ask AI library from services/convex.
  // A git worktree whose node_modules links to another checkout sets AVANA_TURBOPACK_ROOT to a folder holding both.
  turbopack: {
    root: process.env.AVANA_TURBOPACK_ROOT ? path.resolve(process.env.AVANA_TURBOPACK_ROOT) : path.resolve(process.cwd(), ".."),
  },
}

// Error reporting keeps the Sentry SDK; Better Stack ingests its events by DSN and takes the build's
// source maps at its Sentry-compatible upload host. All four values come from the environment (Vercel);
// without the token the upload step is skipped and the build carries on.
const sourceMapUpload = {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  sentryUrl: process.env.SENTRY_URL,
  authToken: process.env.SENTRY_AUTH_TOKEN,
}

export default withSentryConfig(withBundleAnalyzer(nextConfig), {
  ...sourceMapUpload,
  sourcemaps: { disable: !sourceMapUpload.authToken },
  // The build plugin would otherwise report its own errors and timings to sentry.io.
  telemetry: false,

  // Only print logs for uploading source maps in CI
  silent: !process.env.CI,

  // Upload a larger set of source maps for prettier stack traces (increases build time)
  widenClientFileUpload: true,

  // No `tunnelRoute`: the SDK's tunnel only rewrites to *.sentry.io DSNs. The browser SDK posts to
  // app/monitoring/route.ts instead (`tunnel` in app/lib/monitoring/sentry-client.ts).

  webpack: {
    // Tree-shaking options for reducing bundle size
    treeshake: {
      // Automatically tree-shake Sentry logger statements to reduce bundle size
      removeDebugLogging: true,
    },
  },
})
