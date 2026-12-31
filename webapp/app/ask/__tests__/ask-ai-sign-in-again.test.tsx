import { act, cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const siwe = vi.hoisted(() => ({ lapsed: false, listeners: new Set<() => void>() }))
vi.mock("@/app/lib/siwe/auth-store", () => ({
  getSiweSession: () => null,
  fetchSiweAccessToken: async () => null,
  siweSessionLapsed: () => siwe.lapsed,
  subscribeSiwe: (listener: () => void) => {
    siwe.listeners.add(listener)
    return () => siwe.listeners.delete(listener)
  },
}))
vi.mock("@/app/lib/siwe/use-siwe-auth", () => ({ useLiveSiweToken: () => null }))
vi.mock("@/app/lib/convex/siwe-convex-provider", () => ({ getSiweConvexClient: () => null }))
vi.mock("@/app/lib/network-mode/client", () => ({ useNetworkMode: () => "sandbox", currentNetworkMode: () => "sandbox" }))
vi.mock("@/app/lib/ask-ai/guest-auth-store", () => ({
  getAskAIGuestToken: () => ({ jwt: "guest-jwt", subject: "ask-guest:x" }),
  refreshAskAIGuestToken: async () => "guest-jwt",
  setAskAIGuestToken: () => {},
  useAskAIGuestToken: () => ({ jwt: "guest-jwt", subject: "ask-guest:x" }),
}))
vi.mock("@/app/lib/transact-access", () => ({
  useTransactAccessCta: () => ({ label: "Get Started", href: "/get-started", onClick: undefined }),
}))

import { AskAIConvexBoundary } from "../ask-ai-convex-boundary"

beforeEach(() => {
  siwe.lapsed = false
})
afterEach(cleanup)

// A sign-in whose session ended was quietly switched to the browser's guest: other chats, another 50 messages.
describe("Ask AI after a sign-in ends", () => {
  it("asks for a new sign-in and never opens as the guest", () => {
    siwe.lapsed = true
    render(
      <AskAIConvexBoundary>
        <div data-testid="ask-ai-guest-page" />
      </AskAIConvexBoundary>,
    )
    expect(screen.getByTestId("ask-ai-sign-in-again")).toBeTruthy()
    expect(screen.getByText("Connect a wallet first.")).toBeTruthy()
    expect(screen.getByRole("link", { name: "Get Started" })).toBeTruthy()
    expect(screen.queryByTestId("ask-ai-guest-page")).toBeNull()
  })

  it("asks as soon as the session ends while the page is open", () => {
    render(
      <AskAIConvexBoundary>
        <div data-testid="ask-ai-guest-page" />
      </AskAIConvexBoundary>,
    )
    expect(screen.queryByTestId("ask-ai-sign-in-again")).toBeNull()
    act(() => {
      siwe.lapsed = true
      for (const listener of siwe.listeners) listener()
    })
    expect(screen.getByTestId("ask-ai-sign-in-again")).toBeTruthy()
  })
})
