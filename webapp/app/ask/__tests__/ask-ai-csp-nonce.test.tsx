import { renderToString } from "react-dom/server"
import { afterEach, describe, expect, it } from "vitest"
import { AskAILoadingBody, resetAskAILoadingClock } from "@/app/ask/components/ask-ai-skeleton"
import { CspNonceProvider } from "@/app/lib/csp-nonce"

afterEach(() => {
  resetAskAILoadingClock()
  window.sessionStorage.clear()
})

// The strict CSP (proxy.ts: 'nonce-…' 'strict-dynamic') blocked the greeting's inline script on every /ask load. The
// script is only in the server's HTML, so the server render is what is checked.
describe("Ask AI's inline greeting script", () => {
  it("carries the request's nonce", () => {
    const html = renderToString(
      <CspNonceProvider nonce="nonce-from-proxy">
        <AskAILoadingBody />
      </CspNonceProvider>,
    )
    const scripts = html.match(/<script(?![^>]*type=)[^>]*>/g) ?? []
    expect(scripts.length).toBeGreaterThan(0)
    for (const script of scripts) expect(script).toContain('nonce="nonce-from-proxy"')
  })
})
