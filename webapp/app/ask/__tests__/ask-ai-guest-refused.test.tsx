import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("@/app/lib/siwe/auth-store", () => ({
  getSiweSession: () => null,
  fetchSiweAccessToken: async () => null,
  siweSessionLapsed: () => false,
  subscribeSiwe: () => () => {},
}))
vi.mock("@/app/lib/siwe/use-siwe-auth", () => ({ useLiveSiweToken: () => null, useHydrated: () => true }))
vi.mock("@/app/lib/convex/siwe-convex-provider", () => ({ getSiweConvexClient: () => null }))
vi.mock("@/app/lib/network-mode/client", () => ({ useNetworkMode: () => "sandbox", currentNetworkMode: () => "sandbox" }))
vi.mock("@/app/lib/ask-ai/guest-auth-store", () => ({
  getAskAIGuestToken: () => null,
  refreshAskAIGuestToken: async () => null,
  setAskAIGuestToken: () => {},
  useAskAIGuestToken: () => null,
}))
vi.mock("@/app/lib/convex/park-hidden-socket", () => ({ parkWhileHidden: () => {} }))
vi.mock("convex/react", () => ({
  ConvexReactClient: class {},
  ConvexProviderWithAuth: ({ children }: { children: unknown }) => children,
}))

afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

async function renderBoundary(status: number, body: object = { code: "x" }) {
  vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://example.convex.cloud")
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status })))
  vi.resetModules()
  const { AskAIConvexBoundary } = await import("../ask-ai-convex-boundary")
  render(
    <AskAIConvexBoundary>
      <div data-testid="ask-ai-guest-page" />
    </AskAIConvexBoundary>,
  )
}

// A browser the bot check refuses was told to try again in a moment, with a Retry that is refused every time.
describe("a guest session the bot check refuses", () => {
  it("keeps the empty view, with no connecting hint, until the person does something", async () => {
    await renderBoundary(403, { code: "bot_detected", error: "This request looks automated. Reload the page and try again." })
    await waitFor(() => expect(fetch).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(screen.getByTestId("ask-ai-loading-body")).toBeTruthy()
    expect(screen.queryByRole("alert")).toBeNull()
    expect(screen.queryByTestId("ask-ai-loading-connecting")).toBeNull()
  })

  it("shows the bot check's own words once the person acts, with no Retry", async () => {
    await renderBoundary(403, { code: "bot_detected", error: "This request looks automated. Reload the page and try again." })
    await waitFor(() => expect(fetch).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 0))
    fireEvent.keyDown(screen.getByTestId("ask-ai-loading-input"), { key: "a" })
    expect(await screen.findByRole("alert")).toHaveTextContent("This request looks automated. Reload the page and try again.")
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull()
    expect(screen.queryByTestId("ask-ai-guest-page")).toBeNull()
  })

  it("says Ask AI is unavailable when the refusal has no words, still with no Retry", async () => {
    await renderBoundary(403)
    await waitFor(() => expect(fetch).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 0))
    fireEvent.pointerDown(screen.getByTestId("ask-ai-loading-input"))
    expect(await screen.findByRole("alert")).toHaveTextContent("Ask AI is temporarily unavailable. Try again in a moment.")
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull()
  })

  it("keeps the Retry for a server that is down for a moment", async () => {
    await renderBoundary(503)
    expect(await screen.findByRole("alert")).toHaveTextContent("Ask AI is temporarily unavailable. Try again in a moment.")
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy()
  })
})
