# Hosting the webapp on Vercel

The monorepo webapp replaces the standalone Sandbox on Vercel. One project serves:

- Ethereum Sepolia (the default on a fresh visit);
- Base Sepolia;
- Sandbox, the simulated practice mode, which needs no wallet.

Users pick the network in Preferences → Network. See `app/lib/network-mode/DESIGN.md`.

## Project settings

| Setting | Value |
|---|---|
| Framework preset | Next.js |
| Root Directory | `webapp` |
| Include files outside the Root Directory | On (the webapp imports `services/convex/convex` and `packages/*`; `turbopack.root` is the monorepo root) |
| Install command | `npm ci` from the monorepo root (npm workspaces; Vercel runs it at the root when the Root Directory is a workspace) |
| Build command | `npm run build` (`scripts/run-next.mjs build`) |
| Node.js | 24.x |
| Ignored Build Step | `node scripts/vercel-ignore-build.mjs`, from `vercel.json` (always builds on production) |
| Function regions | Home page (`app/page.tsx`): iad1, sfo1, fra1, sin1, syd1 (`vercel.json`); everything else uses the project default |

There is no `vercel.json` at the repository root.

`AVANA_TURBOPACK_ROOT` is for local git worktrees only. Leave it unset on Vercel.

## Environment variables

Every variable is documented in `.env.example`. The cutover needs the following.

**Network list**
- `NEXT_PUBLIC_AVANA_SANDBOX_MODE=1` turns on the network list and Sandbox.
- `NEXT_PUBLIC_AVANA_HOSTED_BUILD` is set by `next.config.mjs` from `VERCEL`. Do not set it by hand.
- With it, the menu lists Ethereum Sepolia, Base Sepolia and Sandbox, without Anvil.

**Chains (Sepolia deployments)**
- `NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID=11155111`
- `NEXT_PUBLIC_AVANA_BASE_CHAIN_ID=84532`
- `NEXT_PUBLIC_AVANA_CHAIN_ID=11155111`
- `NEXT_PUBLIC_RPC_ETHEREUM` and `NEXT_PUBLIC_RPC_BASE`: a browser key of their own, restricted to the app's domains. `next.config.mjs` refuses a build that reuses the services' key.
- `NEXT_PUBLIC_AVANA_SWAP_PROVIDER=cow-swap`
- `NEXT_PUBLIC_AVANA_UMBRELLA_DEPLOYMENTS`: the Sepolia Umbrella records, once deployed.
- Leave `NEXT_PUBLIC_AVANA_NETWORK_LABEL` empty: the network badge then follows the selected mode (Sepolia, Base Sepolia, Sandbox).

**Backend (services/convex)**
- `NEXT_PUBLIC_CONVEX_URL` and `NEXT_PUBLIC_CONVEX_SITE_URL`. These are also added to the CSP connect-src.
- `CONVEX_SESSION_SECRET`, `CONVEX_RATE_LIMIT_SECRET`, `MARKET_HISTORY_REVALIDATION_SECRET`.

**Sign-in**
- `NEXT_PUBLIC_SIWE_ISSUER` (the production origin) and `SIWE_JWT_PRIVATE_JWK`
- `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID`
- `ASK_AI_GUEST_SECRET`

**Monitoring**
- `NEXT_PUBLIC_SENTRY_DSN` and `SENTRY_AUTH_TOKEN`, copied from the Sandbox project.
- Vercel Analytics and Speed Insights load on their own on Vercel (`app/layout.tsx`).

**Leave unset in production**
- `FAUCET_URL`
- `NEXT_PUBLIC_DEV_OPEN_GATE`
- `NEXT_PUBLIC_PLAYWRIGHT_TEST_MODE`
- `NEXT_PUBLIC_LIGHTHOUSE_AUDIT_MODE`
- `AVANA_TURBOPACK_ROOT`

**Sandbox price routes**
- Sandbox prices come from `/api/token-prices` (DefiLlama) and `/api/stock-prices` (Yahoo, or Finnhub with `STOCK_PRICE_API_KEY`).
- Both are same-origin, CDN-cached routes in this app.
- The Sandbox engine, its catalog and its data ship with the build (`webapp/sandbox/`) and run in the browser tab, so Sandbox needs no backend of its own.

## Domains

1. Point the Sandbox domain at this project once the cutover is approved.
2. Set `NEXT_PUBLIC_SIWE_ISSUER` (and `SIWE_JWT_ISSUER` on Convex) to that origin.
3. Redirects from old Sandbox links (for example `/multiply` → `/loop`, which exists in the app) are a separate step.

The live Vercel project is not changed by this repository.

## Caching and navigation

What the app uses today:

| Area | Behaviour |
|---|---|
| CDN | `Cache-Control` on the public read routes (`/api/fx-rates`, `/api/stock-prices`, `/api/token-prices`, `/llms.txt`); `no-store` and private on session routes |
| Server reads | Cross-request caches (`unstable_cache`, `shareMarketRead`, `publicMetadataCache`) are keyed by network mode (`readScopeKey`), so Sandbox, Ethereum Sepolia and Base Sepolia never share a cached answer |
| Wallet data | Never cached on the server |
| Instant navigation | `loading.tsx` in `dashboard`, `lend`, `borrow`, `loop`, `swap`, `umbrella` and `ask`: a client navigation paints the route's skeleton at once while the page streams in |

### Cache Components, Partial Prefetching and view transitions

These are Next 16.4 features: `cacheComponents: true` with `partialPrefetching: true` in `next.config.mjs`, and `<ViewTransition>` from React 19.3, which Next bundles. They are not on yet, for these reasons:

1. **React types.** The webapp still declares `react`, `react-dom` and `@types/react*` 18.3. The App Router already runs on Next's bundled React 19.3. `<ViewTransition>` needs the 19.x types to typecheck. The upgrade is a dependency change of its own: install, lockfile and a full typecheck.

2. **Request-time reads in the root layout.** `app/layout.tsx` reads cookies and headers at the root, outside any Suspense boundary:
   - the network mode;
   - the SIWE session;
   - the CSP nonce from `proxy.ts`;
   - the server price seed.

   Under Cache Components the static shell would be empty and every route would report a blocking prerender. The migration moves each read into Suspense-wrapped server components below `<body>`. The network-mode head script then sets `data-network-mode` on the client, with no server value to compare against.

   The price seed sits outside Suspense on purpose, because streaming turned `notFound()` and `redirect()` into soft 200s. That trade-off has to be revisited.

3. **Segment config.** Route segment config must go:
   - `export const runtime` (`api/ask-ai/session`);
   - `dynamic = "force-dynamic"` (`api/siwe/*`, `api/faucet/grant`);
   - `force-static` (`llms.txt`);
   - `revalidate` (`api/token-prices`).

   Each becomes `"use cache"` with `cacheLife`, or plain request-time handling.

4. **Per-mode correctness.** A `"use cache"` scope cannot read cookies.
   - Every cached read takes the mode's `scopeKey` as an argument, read outside the cache (`scopedPublicConvexClient`), and rebuilds its client from it.
   - `isSandboxRequest()` stays outside cached scopes.
   - Wallet reads stay uncached.

5. **Kept-alive routes.** With Cache Components, navigations keep the previous route mounted in `<Activity>`. Page effects must clean up when hidden: `ScrollResetOnNavigate`, `PageLoadingBar` and the Sandbox notice.

Each step needs a production build and Chrome checks in every mode before it ships.
