import { lazy, Suspense, type ComponentType, type ReactNode } from "react"
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({ mode: "sandbox" as string, chainImported: false, sandboxImported: false }))

vi.mock("@/app/lib/network-mode/client", () => ({ useNetworkMode: () => state.mode }))
vi.mock("@/app/lib/convex/siwe-convex-provider", () => ({
  SiweConvexProvider: ({ children }: { children: ReactNode }) => children,
}))
// next/dynamic as React.lazy: a tree's module is imported only when the tree renders.
vi.mock("next/dynamic", () => ({
  default: (loader: () => Promise<ComponentType<{ children: ReactNode }>>) => {
    const Lazy = lazy(() => loader().then((component) => ({ default: component })))
    return (props: { children: ReactNode }) => (
      <Suspense fallback={null}>
        <Lazy {...props} />
      </Suspense>
    )
  },
}))
vi.mock("@/app/lib/sandbox-mode/sandbox-session-providers", () => {
  state.sandboxImported = true
  return { SandboxSessionProviders: ({ children }: { children: ReactNode }) => <div data-testid="sandbox-tree">{children}</div> }
})
vi.mock("@/app/components/chain-session-tree", () => {
  state.chainImported = true
  return { ChainSessionProviders: ({ children }: { children: ReactNode }) => <div data-testid="chain-tree">{children}</div> }
})

import { AvanaSessionProviders } from "../avana-session-providers"

afterEach(cleanup)

// QA window (2 Dec 2026): the chain session tree (viem, the protocol ABIs, the chain readers) was a static import of
// this module, so every Sandbox page, the landing included, downloaded and ran it without rendering it.
describe("AvanaSessionProviders", () => {
  it("renders the Sandbox tree in Sandbox and never imports the chain tree", async () => {
    state.mode = "sandbox"
    render(<AvanaSessionProviders>page</AvanaSessionProviders>)
    expect(await screen.findByTestId("sandbox-tree")).toHaveTextContent("page")
    expect(state.sandboxImported).toBe(true)
    expect(state.chainImported).toBe(false)
  })

  it("renders the chain tree in a chain mode", async () => {
    state.mode = "ethereum-sepolia"
    render(<AvanaSessionProviders>page</AvanaSessionProviders>)
    expect(await screen.findByTestId("chain-tree")).toHaveTextContent("page")
    expect(screen.queryByTestId("sandbox-tree")).toBeNull()
  })
})
