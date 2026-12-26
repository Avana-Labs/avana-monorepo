// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({ lps: undefined as unknown, hydrate: vi.fn(), save: vi.fn() }))

vi.mock("@/app/lib/borrow-system/use-chain-borrow-positions", () => ({ useChainBorrowPositions: () => undefined }))
vi.mock("@/app/lib/lend-system/chain-lend-refs", () => ({ useLendHubAssetRefs: () => undefined }))
vi.mock("@/app/lib/borrow-system/chain-refs", () => ({ setPledgeableLps: () => undefined }))
vi.mock("@/app/lib/swap-system/use-convex-wallet-balances", () => {
  const NO_LP_POSITIONS: unknown[] = []
  return { NO_LP_POSITIONS, useWalletLpPositions: () => (state.lps === "none" ? NO_LP_POSITIONS : state.lps) }
})
vi.mock("@/app/lib/chain/device-copy", () => ({ WALLET_LP_COPY: "wallet-lp", saveDeviceCopy: state.save }))
vi.mock("../avana-sessions-context", () => ({ useBorrowSessionContext: () => ({ hydrateWalletLpBalances: state.hydrate }) }))

import { ChainBorrowPositionsHydrator } from "../chain-borrow-positions-hydrator"

const WALLET = "0x00000000000000000000000000000000000000aa"

afterEach(() => {
  cleanup()
  state.hydrate.mockReset()
  state.save.mockReset()
})

describe("the wallet's kept LP copy", () => {
  it("is never replaced by a frame with nothing to read", () => {
    state.lps = "none"
    render(<ChainBorrowPositionsHydrator walletId={WALLET} />)
    expect(state.hydrate).toHaveBeenCalledWith(WALLET, {})
    expect(state.save).not.toHaveBeenCalled()
  })

  it("is replaced by each read of the wallet, an empty one too", () => {
    state.lps = []
    render(<ChainBorrowPositionsHydrator walletId={WALLET} />)
    expect(state.save).toHaveBeenCalledWith("wallet-lp", WALLET, {})
    cleanup()
    state.lps = [{ market: { poolSlug: "pool-a", valueUsd6: 5n } }, { market: { poolSlug: "pool-a", valueUsd6: 7n } }, { market: null }]
    render(<ChainBorrowPositionsHydrator walletId={WALLET} />)
    expect(state.save).toHaveBeenLastCalledWith("wallet-lp", WALLET, { "pool-a": 12n })
  })
})
