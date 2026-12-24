import "./globals.css"
import type { Metadata } from "next"
import { cookies, headers } from "next/headers"
import type React from "react"
import { Suspense } from "react"
import { AnalyticsErrorSuppressor } from "./components/analytics-error-boundary"
import { SiteAnalytics } from "./components/site-analytics"
import { ThemeProvider } from "./components/theme-provider"
import { DisplayPreferencesProvider } from "./components/display-preferences"
import { LANGUAGE_COOKIE, languageFromCookie } from "./lib/i18n/language-cookie"
import { LANGUAGE_HTML_LANG, isRtlLanguage } from "./lib/i18n/language-html-lang"
import { WalletGateProvider } from "./lib/web3/wallet-gate"
import { SiweServerSessionProvider } from "./lib/siwe/use-siwe-auth"
import { readActiveSiweSession } from "./lib/siwe/session-store"
import { SIWE_PARKED_COOKIE, unparkedSession } from "./lib/siwe/parked"
import { Web3ProviderBoundary } from "./lib/web3/web3-provider-boundary"
import { PageLoadingBar } from "./components/page-loading-bar"
import { ScrollResetOnNavigate } from "./components/scroll-reset-on-navigate"
import { ViewTransitionGuard } from "./lib/ui/view-transition-guard"
import { ConditionalSiteChrome } from "./components/conditional-site-chrome"
import { OnboardingGate } from "./components/onboarding/onboarding-gate"
import { ONBOARDED_COOKIE } from "./components/onboarding/onboarded-cookie"
import { CurrencyDisplayBoundary } from "./components/currency-display-boundary"
import { AccountPanelDataHost } from "./components/account-panel-data-host"
import { ProductRuntimeProviders } from "./components/product-runtime-providers"
import { IconWarmup } from "@/app/components/icon-warmup"
import { PageWarmup } from "@/app/components/page-warmup"
import { ReferralCapture } from "./components/referral-capture"
import { SITE_URL } from "./lib/site-url"
import { SchemaMarkup, buildOrganizationSchema, buildWebSiteSchema } from "./components/seo/schema"
import { loadServerTokenPrices } from "./lib/prices/server-hydrate"
import { readNetworkMode } from "./lib/network-mode/server"
import { networkModeBootstrapScript } from "./lib/network-mode/bootstrap-script"
import { NetworkModeProvider } from "./lib/network-mode/client"
import { NetworkSwitchStatus } from "./components/network-mode/network-switch-status"
import { diatypeFontFaceCss } from "./lib/fonts/diatype"
import { DiatypePreload } from "./lib/fonts/diatype-preload"
import { CspNonceProvider } from "./lib/csp-nonce"
// Only load Vercel Analytics / Speed Insights when actually running on Vercel — their
// scripts are served by Vercel's edge (/_vercel/*), so a local `next start` build 404s
// on them and logs console errors (a Lighthouse best-practices failure). On Vercel the
// VERCEL env var is set and the scripts resolve normally.
const enableProductionAnalytics = process.env.NODE_ENV === "production" && Boolean(process.env.VERCEL)

const themeBootstrapScript = `(()=>{const storageKey="avana-theme";const root=document.documentElement;const storedTheme=window.localStorage.getItem(storageKey);const theme=storedTheme==="light"||storedTheme==="dark"||storedTheme==="system"?storedTheme:"light";const systemTheme=window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";const resolvedTheme=theme==="system"?systemTheme:theme;root.classList.toggle("dark",resolvedTheme==="dark");root.style.colorScheme=resolvedTheme})()`

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: "Avana - Borrow Against LP Positions on Aave v4",
    template: "%s | Avana",
  },
  description:
    "Unlock liquidity from your LP tokens. Borrow up to 80% against Uniswap, Curve, and Balancer positions while continuing to earn trading fees on Aave v4.",
  applicationName: "Avana",
  authors: [{ name: "Avana Team" }],
  creator: "Avana",
  publisher: "Avana",
  keywords: [
    "DeFi",
    "Liquidity Provider",
    "LP tokens",
    "Collateral",
    "Borrowing",
    "Aave v4",
    "Uniswap",
    "Curve",
    "Balancer",
    "AMM",
    "Lending",
    "Yield Farming",
  ],
  alternates: {
    canonical: "/",
  },
  // Default every app route to noindex: the wallet gate serves crawlers the onboarding shell, and
  // the marketing host (www.avana.cc) owns brand SEO. Routes with real public content opt back in
  // via buildSeoMetadata({ index: true }) — currently only / and /ask.
  robots: { index: false, follow: true },
  openGraph: {
    type: "website",
    url: SITE_URL,
    siteName: "Avana",
    title: "Avana - Borrow Against LP Positions on Aave v4",
    description: "Unlock liquidity from your LP tokens while continuing to earn trading fees.",
    // og:image is supplied by app/opengraph-image.tsx (auto-resolved to the serving
    // origin, so the X share card works on whichever domain hosts the app).
  },
  twitter: {
    card: "summary_large_image",
    title: "Avana - Borrow Against LP Positions",
    description: "Unlock liquidity from your LP tokens on Aave v4",
  },
  // The tab's icon is the bare mark, filling its square: black, or white when the browser is dark (Josue, 23 Dec
  // 2026); the SVG's own prefers-color-scheme picks. The home-screen icon keeps the white mark on brand cyan (S7-34),
  // as app/manifest.ts does.
  icons: {
    icon: [{ url: "/favicon.svg", type: "image/svg+xml", sizes: "any" }],
    apple: [{ url: "/icon-192.png", sizes: "192x192" }],
  },
}

// Every page renders per request: the strict CSP carries a per-request nonce (proxy.ts), which a
// prerendered static shell cannot hold. This opts the whole app out of static-shell validation.
export const instant = false

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Fetch the live oracle prices once on the server: this hydrates the server-side canonical
  // store (server-computed price surfaces render live) AND yields the seed handed to the client
  // TokenPricesContext, so CLIENT-rendered prices are live from SSR. FX is intentionally not
  // fetched here: DisplayPreferencesProvider applies its local cache and refreshes in the browser,
  // while the server always renders USD. A root-level FX request only delayed every route.
  // Awaited here rather than behind a Suspense boundary: streaming the page body after the shell
  // turns notFound()/redirect() into soft 200s. The seed's 250ms cold-cache cap bounds the wait.
  // The tab's network mode (session cookie kept by the head bootstrap); null with the rollout flag off.
  // Hydrate signed-in state only from a live browser session; only wallet metadata goes to the client.
  const jar = await cookies()
  const sessionJwt = jar.get("avana_siwe")?.value
  // At the same time, not one after the other: a signed-in visitor's session check is a Convex round trip that used
  // to start only once the prices were in. The per-request CSP nonce (set by middleware) is for the inline scripts.
  const [networkMode, initialTokenPrices, verified, requestHeaders] = await Promise.all([
    readNetworkMode(),
    loadServerTokenPrices(),
    readActiveSiweSession(sessionJwt),
    headers(),
  ])
  const nonce = requestHeaders.get("x-nonce") ?? undefined
  // A wallet the browser disconnected keeps its sign-in for a quick reconnect (#40), but is not painted meanwhile.
  const serverSession = unparkedSession(verified ? { wallet: verified.wallet } : null, jar.get(SIWE_PARKED_COOKIE)?.value)
  // The onboarding gate's "done" hint for this browser, trusted only when it names the verified
  // session wallet, so the product is server-rendered for returning users while a different/new
  // wallet still waits for Convex behind the skeleton.
  const onboardedCookie = jar.get(ONBOARDED_COOKIE)?.value?.toLowerCase()
  const onboardedWallet = serverSession && onboardedCookie === serverSession.wallet.toLowerCase() ? onboardedCookie : undefined
  // The viewer's language (the cookie the browser keeps beside its stored choice): the first HTML is in it, words and
  // digits, instead of English switched after the page loads.
  const initialLanguage = languageFromCookie(jar.get(LANGUAGE_COOKIE)?.value)

  return (
    <html
      lang={LANGUAGE_HTML_LANG[initialLanguage]}
      dir={isRtlLanguage(initialLanguage) ? "rtl" : undefined}
      data-network-mode={networkMode ?? undefined}
      // The app has its own 14 languages: a browser's auto-translate rewrites the text before React hydrates it.
      translate="no"
      suppressHydrationWarning
    >
      <head>
        <meta name="google" content="notranslate" />
        {/* The body font (lib/fonts/diatype.ts): preloaded from its fixed public address and declared
            inline, so it never waits on, or loses, a separately served CSS chunk. */}
        <DiatypePreload />
        <style nonce={nonce} dangerouslySetInnerHTML={{ __html: diatypeFontFaceCss }} />
        <link
          rel="preload"
          as="image"
          href="/avana-wordmark-h36.png"
          imageSrcSet="/avana-wordmark-h36.png 1x, /avana-wordmark-h72.png 2x, /avana-wordmark-h108.png 3x"
          fetchPriority="high"
          media="(min-width: 1280px)"
        />
        {/* No preload for the logo icon here: React writes one, first in the head and at high priority, for the
            header's own `<img>` (BrandIcon), and a second copy only made the list of preloads longer. */}
        {/* Inline so theme/color-scheme apply before first paint — external src added a
            network hop and could shift scrollbar-gutter when overlays open. */}
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: themeBootstrapScript }} suppressHydrationWarning />
        {networkMode ? (
          <script
            nonce={nonce}
            dangerouslySetInnerHTML={{ __html: networkModeBootstrapScript() }}
            suppressHydrationWarning
          />
        ) : null}
        {/* Site-wide JSON-LD in <head> so it lands in the served HTML shell (static/AI crawlers
            read it) on every route, independent of the wallet gate that intercepts page bodies. */}
        <SchemaMarkup data={[buildWebSiteSchema(), buildOrganizationSchema()]} />
      </head>
      <body className="min-h-screen bg-background">
        <ReferralCapture />
        <IconWarmup />
        <PageWarmup />
        {/* The nonce for a client component's own inline script (ask-ai-skeleton's greeting). */}
        <CspNonceProvider nonce={nonce}>
        <NetworkModeProvider mode={networkMode}>
        <ThemeProvider attribute="class" defaultTheme="light" enableSystem disableTransitionOnChange>
          <DisplayPreferencesProvider initialLanguage={initialLanguage}>
            <SiweServerSessionProvider session={serverSession}>
              <WalletGateProvider>
                <Web3ProviderBoundary>
                  {/* Site chrome (header + action-route suppression) is hoisted ABOVE the
                    session/auth gates so the header stays painted through every loading
                    state — the gates only ever swap the content region below it. Header's
                    subtree reads no gated context (currency/token-price/convex/session). */}
                  <ConditionalSiteChrome>
                    <Suspense fallback={null}>
                      <PageLoadingBar />
                    </Suspense>
                    <ScrollResetOnNavigate />
                    <ViewTransitionGuard />
                    <OnboardingGate onboardedWallet={onboardedWallet}>
                      <ProductRuntimeProviders initialTokenPrices={initialTokenPrices}>
                        <CurrencyDisplayBoundary>
                          {/* The header's account panel reads the page's providers through it (H15). */}
                          <AccountPanelDataHost />
                          {children}
                        </CurrencyDisplayBoundary>
                      </ProductRuntimeProviders>
                    </OnboardingGate>
                  </ConditionalSiteChrome>
                </Web3ProviderBoundary>
              </WalletGateProvider>
            </SiweServerSessionProvider>
            {/* Inside the preferences: it reads in the viewer's language. */}
            {networkMode ? <NetworkSwitchStatus /> : null}
          </DisplayPreferencesProvider>
        </ThemeProvider>
        </NetworkModeProvider>
        </CspNonceProvider>
        {enableProductionAnalytics ? <AnalyticsErrorSuppressor /> : null}
        {enableProductionAnalytics ? <SiteAnalytics /> : null}
      </body>
    </html>
  )
}
