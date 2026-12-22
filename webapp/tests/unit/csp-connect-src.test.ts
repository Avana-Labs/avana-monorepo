import { ORDER_BOOK_PROD_CONFIG } from "@cowprotocol/cow-sdk"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { COW_CHAIN_IDS } from "../../app/lib/swap-system/providers/cow-swap"
import { TARGET_CHAIN } from "../../app/lib/web3/target-chain"

async function resolveConnectSrc() {
  // The CSP is built in lib/content-security-policy.mjs (used by proxy.ts). connect-src reads
  // the Convex env at build time, so reset the module registry and re-import after stubbing env.
  vi.resetModules()
  const mod = await import("../../lib/content-security-policy.mjs")
  const csp = mod.buildContentSecurityPolicy({ nonce: "test-nonce", isDev: false })
  const directive = csp.split("; ").find((d) => d.startsWith("connect-src")) as string
  return directive.slice("connect-src ".length).split(" ")
}

describe("CSP connect-src (#137)", () => {
  it("allows configured browser RPC origins in production", async () => {
    vi.stubEnv("NEXT_PUBLIC_RPC_ETHEREUM", "http://127.0.0.1:8545/")
    vi.stubEnv("NEXT_PUBLIC_RPC_BASE", "https://sepolia.base.org/rpc")
    const origins = await resolveConnectSrc()
    expect(origins).toContain("http://127.0.0.1:8545")
    expect(origins).toContain("https://sepolia.base.org")
    expect(origins).not.toContain("https:")
    expect(origins).not.toContain("http:")
  })

  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://example-app.convex.cloud")
    vi.stubEnv("NEXT_PUBLIC_CONVEX_SITE_URL", "https://example-app.convex.site")
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  it("does not allow blanket https: or wss:", async () => {
    const sources = await resolveConnectSrc()
    expect(sources).not.toContain("https:")
    expect(sources).not.toContain("wss:")
  })

  it("lists the explicit Convex origins in both transports so realtime works", async () => {
    const sources = await resolveConnectSrc()
    expect(sources).toContain("https://example-app.convex.cloud")
    expect(sources).toContain("wss://example-app.convex.cloud")
    expect(sources).toContain("https://example-app.convex.site")
    expect(sources).toContain("wss://example-app.convex.site")
  })

  it("keeps the wallet/RPC origins the client needs", async () => {
    const sources = await resolveConnectSrc()
    expect(sources).toContain("'self'")
    expect(sources).toContain("https://eth.merkle.io")
    expect(sources).toContain("wss://relay.walletconnect.org")
    expect(sources).toContain("https://*.coinbase.com")
  })

  it("allows the default RPC selected by the wallet transport", async () => {
    const sources = await resolveConnectSrc()
    for (const endpoint of TARGET_CHAIN.rpcUrls.default.http) {
      expect(sources).toContain(new URL(endpoint).origin)
    }
  })

  it("allows the CoW order book the Swap page quotes and posts orders through, on every CoW chain", async () => {
    const sources = await resolveConnectSrc()
    expect(sources).toContain("https://api.cow.fi")
    // The URLs the installed SDK builds for env "prod" without an API key (TradingSdk, OrderBookApi).
    for (const chainId of COW_CHAIN_IDS) {
      const base = ORDER_BOOK_PROD_CONFIG[chainId as keyof typeof ORDER_BOOK_PROD_CONFIG]
      expect(base, `order book of chain ${chainId}`).toBeTypeOf("string")
      expect(sources).toContain(new URL(base).origin)
    }
  })

  it("allows only the CoW host the app calls: no wildcard, staging, partner or IPFS host", async () => {
    const sources = await resolveConnectSrc()
    const cowRelated = sources.filter((source) => /cow\.fi|pinata/.test(source))
    expect(cowRelated).toEqual(["https://api.cow.fi"])
  })

  it("lists exactly the expected production sources, so nothing broader slips in", async () => {
    vi.stubEnv("NEXT_PUBLIC_RPC_ETHEREUM", "")
    vi.stubEnv("NEXT_PUBLIC_RPC_BASE", "")
    const sources = await resolveConnectSrc()
    expect(sources).toEqual([
      "'self'",
      "https://example-app.convex.cloud",
      "wss://example-app.convex.cloud",
      "https://example-app.convex.site",
      "wss://example-app.convex.site",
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
      "https://api.cow.fi",
      "https://status.avana.cc",
      "https://ethereum-rpc.publicnode.com",
      "https://rpc.mevblocker.io",
      "https://base-rpc.publicnode.com",
      "https://base-sepolia-rpc.publicnode.com",
      "https://ethereum-sepolia-rpc.publicnode.com",
    ])
  })

  it("continues to block eval in production", async () => {
    const { buildContentSecurityPolicy } = await import("../../lib/content-security-policy.mjs")
    const csp = buildContentSecurityPolicy({ nonce: "test-nonce", isDev: false })
    expect(csp).not.toContain("'unsafe-eval'")
    expect(csp).toContain("'nonce-test-nonce' 'strict-dynamic'")
  })
})
