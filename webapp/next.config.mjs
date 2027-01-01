import path from "node:path"
import process from "node:process"
import { URL } from "node:url"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { readdirSync, readFileSync } from "node:fs"
import bundleAnalyzer from "@next/bundle-analyzer"
import { withSentryConfig } from "@sentry/nextjs/config"
import { sentryDeploymentFlag } from "./app/lib/monitoring/sentry-deployment-flag.mjs"
import { assertBrowserRpc } from "./app/lib/web3/browser-rpc-guard.mjs"

const isDev = process.env.NODE_ENV === "development"

// Settings shows "v{version} · {commit}": the package version, and the deployment's commit (Vercel) or the
// checkout's (a local build); empty when neither is known.
// Avana's logo files keep their names when redrawn and browsers keep them a week: their addresses carry a digest of the
// files' bytes (app/lib/brand-assets.ts), so a redrawn logo gets a new address and no browser shows the old one.
function brandAssetVersion() {
  const hash = createHash("sha1")
  for (const folder of ["public", "public/illustrations"]) {
    const files = readdirSync(new URL(`./${folder}/`, import.meta.url))
      .filter((name) => /^(avana-.*\.(png|webp|svg)|favicon\.svg|icon-\d+\.png)$/.test(name))
      .sort()
    for (const name of files) hash.update(name).update(readFileSync(new URL(`./${folder}/${name}`, import.meta.url)))
  }
  return hash.digest("hex").slice(0, 8)
}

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
// Avana's own logos and drawings: a week from the browser itself, then refreshed behind the page. Asked again on every
// load (the hosting default), the header's logo came in after the page.
export const BRAND_ASSET_CACHE_HEADER = { key: "Cache-Control", value: "public, max-age=604800, stale-while-revalidate=31536000" }
export const BRAND_ASSET_SOURCES = ["/avana-:name.png", "/asset-rewards/:path*", "/illustrations/:path*"]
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
// Each page's action words, the last part of an action's readable address (ACTION_WORDS in app/lib/action-system/action-words.ts).
const ACTION_ROUTE_WORDS = {
  borrow: "pledge|borrow|repay|remove|collect",
  earn: "deposit|withdraw",
  leverage: "open|increase|deleverage|close",
}

// Each market page an action's address sits on, and what the action route reads of it (its page, kind and segments).
const ACTION_MARKET_PAGES = {
  "/earn/:network(sandbox|sepolia)/:token": "earn&__kind=earn&__network=:network&__a=:token",
  "/borrow/:network(sandbox|sepolia)/collateral/:spoke/:pair": "borrow&__kind=pool&__network=:network&__a=:spoke&__b=:pair",
  "/borrow/:network(sandbox|sepolia)/borrowable/:spoke/:token": "borrow&__kind=asset&__network=:network&__a=:spoke&__b=:token",
  "/leverage/:network(sandbox|sepolia)/:spoke/:pair": "leverage&__kind=loop&__network=:network&__a=:spoke&__b=:pair",
}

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
    NEXT_PUBLIC_AVANA_BRAND_VERSION: brandAssetVersion(),
  },
  typescript: {
    // Skipped on every Vercel build: the type check ran the production build out of memory (SIGKILL), and CI
    // (services.yml) already runs `tsc --noEmit` on every pull request that changes webapp/ before it reaches main.
    // The CI build job skips it too (AVANA_SKIP_BUILD_TYPECHECK): its checks job runs the same tsc in parallel.
    ignoreBuildErrors: !!process.env.VERCEL || process.env.AVANA_SKIP_BUILD_TYPECHECK === "1",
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
    // A dev server on a shared machine can set AVANA_DEV_LOW_MEMORY=1 to drop its compile cache from memory after each
    // save to disk (reloaded from disk when needed), so many pages opened in one session don't hold gigabytes.
    // Development only; the build is unaffected.
    ...(process.env.AVANA_DEV_LOW_MEMORY === "1" ? { turbopackMemoryEviction: "full" } : {}),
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
    // 3,461 KB the page downloads.
    turbopackChunking: { generateComponentChunks: true },
  },
  // No redirects: a moved page's links are changed where they are written, and links saved in the database are read at
  // today's address (app/lib/stored-links.ts). Every old address is "Page not found".
  async rewrites() {
    return {
      // An action's address (app/lib/action-system/action-words.ts) is its market page's with `?action=<word>`, served
      // by the one action route; the page without it is the market page. A short one (/borrow/pledge) and an older one
      // (/earn/usdc/deposit, /borrow/<pool>/<word>/<n>) are served there too. Only these words match.
      beforeFiles: [
        ...Object.entries(ACTION_MARKET_PAGES).map(([source, page]) => ({
          source,
          has: [{ type: "query", key: "action", value: `(?<word>${ACTION_ROUTE_WORDS[page.split("&")[0]]})` }],
          destination: `/actions/:word?__page=${page}`,
        })),
        ...Object.entries(ACTION_ROUTE_WORDS).flatMap(([page, words]) => [
          { source: `/${page}/:word(${words})`, destination: `/actions/:word?__page=${page}` },
          { source: `/${page}/:slug/:word(${words})`, destination: `/actions/:word?__page=${page}&__slug=:slug` },
          { source: `/${page}/:slug/:word(${words})/:n(\\d+)`, destination: `/actions/:word?__page=${page}&__slug=:slug&__n=:n` },
        ]),
        { source: "/rewards/:word(redeem)", destination: "/actions/:word?__page=rewards" },
        // Swap's address is the Trade page's with `?action=swap` (app/lib/action-system/swap-address.ts).
        { source: "/", has: [{ type: "query", key: "action", value: "swap" }], destination: "/actions/swap" },
      ],
      afterFiles: [
        // SIWE → JWT bridge: Convex fetches the OIDC discovery doc + JWKS at these
        // well-known paths to verify the app's JWTs. Served by /api route handlers.
        { source: "/.well-known/openid-configuration", destination: "/api/siwe/openid-configuration" },
        { source: "/.well-known/jwks.json", destination: "/api/siwe/jwks" },
      ],
    }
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
      ...BRAND_ASSET_SOURCES.map((source) => ({ source, headers: [BRAND_ASSET_CACHE_HEADER] })),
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
      // One repository only: the whole host would resize anyone's pictures at our cost.
      { protocol: "https", hostname: "raw.githubusercontent.com", pathname: "/trustwallet/assets/**" },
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
