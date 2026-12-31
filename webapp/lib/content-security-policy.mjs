import { PUBLIC_NODES } from "./public-nodes.mjs"

/* global process, URL */
// (turbopack) runtime rejects native modules like `node:process`. `process.env` and `URL` are

/** Shared Content-Security-Policy builder. */
function convexConnectOrigins() {
  const origins = new Set()
  for (const raw of [process.env.NEXT_PUBLIC_CONVEX_URL, process.env.NEXT_PUBLIC_CONVEX_SITE_URL]) {
    if (!raw) continue
    try {
      const u = new URL(raw)
      const wsProto = u.protocol === "https:" ? "wss:" : "ws:"
      origins.add(`${u.protocol}//${u.host}`)
      origins.add(`${wsProto}//${u.host}`)
    } catch {
      // ignore malformed env
    }
  }
  return [...origins]
}

const thirdPartyConnectOrigins = [
  "https://eth.merkle.io",
  "https://ethereum.reth.rs",
  "https://*.walletconnect.com",
  "https://*.walletconnect.org",
  "wss://relay.walletconnect.com",
  "wss://relay.walletconnect.org",
  "https://api.web3modal.org",
  "https://*.reown.com",
  "https://*.coinbase.com",
  "wss://*.coinbase.com",
  // The SDK runs with env "prod" and no API key, so it never calls barn.api.cow.fi (staging) or partners.cow.fi (API key), and the swap path uploads no appData to IPFS.
  "https://api.cow.fi",
  "https://status.avana.cc",
]

/**
 * Build the CSP header value.
 * @param {{ nonce?: string, isDev?: boolean }} opts
 */
export function buildContentSecurityPolicy({ nonce, isDev = false } = {}) {
  const connectSrc = [
    "'self'",
    ...convexConnectOrigins(),
    ...[process.env.NEXT_PUBLIC_EDGE_BLOB_BASE].filter(Boolean).flatMap((raw) => {
      try {
        const url = new URL(raw)
        return ["http:", "https:"].includes(url.protocol) ? [url.origin] : []
      } catch {
        return []
      }
    }),
    ...thirdPartyConnectOrigins,
    ...Object.values(PUBLIC_NODES).flatMap((urls) => urls.map((url) => new URL(url).origin)),
    ...(isDev ? ["ws:", "http:", "blob:"] : []),
  ].join(" ")

  // Production: nonce + strict-dynamic (no 'unsafe-inline').
  const scriptSrc = isDev
    ? "script-src 'self' 'unsafe-inline' 'unsafe-eval'"
    : `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`

  return [
    "default-src 'self'",
    scriptSrc,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    `connect-src ${connectSrc}`,
    "media-src 'self' blob:",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    // WalletConnect frames verify.walletconnect.{com,org} during connect — allow those.
    "frame-src 'self' https://verify.walletconnect.com https://verify.walletconnect.org",
    "frame-ancestors 'none'",
  ].join("; ")
}
