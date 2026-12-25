import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { BorrowSystemState } from "@/app/lib/borrow-system/model"
import { debtMatchesAsset } from "@/app/lib/action-system/resolve-borrow-context"

// The cards read the wallet's sessions: these render inside one, as the Ask AI page does (a chain visitor without one
// is asked for a wallet instead, ask-ai-proposal-no-session.test.tsx).
vi.mock("@/app/lib/avana-session/avana-sessions-context", async (original) => {
  const { createContext } = await import("react")
  return { ...(await original<object>()), AvanaIdentityContext: createContext<unknown>({ walletId: "0x00000000000000000000000000000000000000c1" }) }
})
vi.mock("@/app/components/action-page/action-page-client", () => ({
  ActionPageClient: (p: { product: string; kind: string; initialAssetId?: string }) => (
    <div data-testid="action">{`${p.product}/${p.kind}/${p.initialAssetId ?? ""}`}</div>
  ),
}))
vi.mock("@/app/actions/swap/swap-page-client", () => ({
  SwapPageClient: (p: { initialFrom?: string; initialTo?: string }) => <div data-testid="swap">{`${p.initialFrom}>${p.initialTo}`}</div>,
}))

import { AskAIProposalPreview, asProposal, proposalButtonLabel, proposalTitle } from "../components/ask-ai-action-proposal"
import { preloadAskAIActionForms } from "../components/ask-ai-lazy"

// Fetched ahead in the app; the tests draw the loaded parts.
await preloadAskAIActionForms()

afterEach(cleanup)

describe("Ask AI proposal → form", () => {
  it.each([
    ["lend", "deposit"],
    ["lend", "withdraw"],
    ["borrow", "borrow"],
    ["borrow", "repay"],
    ["loop", "loop"],
  ])("%s/%s opens that product's own form", (product, kind) => {
    const proposal = asProposal({ proposed: true, type: "action", product, kind, assetId: "gho" })!
    render(<AskAIProposalPreview proposal={proposal} />)
    expect(screen.getByTestId("action").textContent).toBe(`${product}/${kind}/gho`)
  })

  it("swap opens the Swap form", () => {
    render(<AskAIProposalPreview proposal={asProposal({ proposed: true, type: "swap", from: "usdc", to: "gho" })!} />)
    expect(screen.getByTestId("swap").textContent).toBe("usdc>gho")
  })
})

describe("the Pledge card's button", () => {
  it("names the action and the LP, not a pool id", () => {
    const pledge = asProposal({ proposed: true, type: "action", product: "borrow", kind: "supply", marketId: "sepolia-market-3-1", amount: "1979.71", label: "USDC / USDT" })!
    const title = proposalTitle(pledge, (key) => key)
    expect(title).toBe("Pledge")
    expect(proposalButtonLabel(pledge, title)).toBe("Pledge USDC / USDT")
  })
})

describe("debtMatchesAsset", () => {
  const state = {
    assets: {
      "spoke-a:gho": { id: "spoke-a:gho", baseAssetId: "gho", symbol: "GHO" },
      "spoke-b:gho": { id: "spoke-b:gho", baseAssetId: "gho", symbol: "GHO" },
      "spoke-b:usdc": { id: "spoke-b:usdc", baseAssetId: "usdc", symbol: "USDC" },
    },
  } as unknown as BorrowSystemState

  it("finds a GHO debt on another Spoke from the bare symbol or another Spoke's id", () => {
    expect(debtMatchesAsset(state, "spoke-b:gho", "gho")).toBe(true)
    expect(debtMatchesAsset(state, "spoke-b:gho", "GHO")).toBe(true)
    expect(debtMatchesAsset(state, "spoke-b:gho", "spoke-a:gho")).toBe(true)
  })

  it("never matches another asset", () => {
    expect(debtMatchesAsset(state, "spoke-b:usdc", "gho")).toBe(false)
    expect(debtMatchesAsset(state, "spoke-b:usdc", "spoke-a:gho")).toBe(false)
  })
})
