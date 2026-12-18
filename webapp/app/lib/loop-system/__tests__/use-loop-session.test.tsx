import { act, cleanup, renderHook, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { LoopMarket, LoopPosition } from "../types"

const read = vi.hoisted(() => ({ positions: vi.fn() }))
vi.mock("../chain", () => ({ readLoopPositions: read.positions }))
vi.mock("../chain-viem", () => ({ viemLoopChain: () => null, connectedLoopWallet: () => null }))

import { pledgeableLps, setChainBorrowRefs, setPledgeableLps } from "@/app/lib/borrow-system/chain-refs"
import { useLoopSession } from "../use-loop-session"

const wallet = "0x00000000000000000000000000000000000000aa"
const market = { id: "m--usdc", poolSlug: "m", chainId: 11155111, marketId: "103", bands: [] } as unknown as LoopMarket
const lp = { chainId: 11155111, marketId: "103", positionKey: `0x${"0".repeat(63)}1`, valueUsd6: 1_980_000_000n } as never
const inWallet = { id: "loop:11155111:103:0x01", marketSlug: "m", unpledged: true } as unknown as LoopPosition

beforeEach(() => {
  setChainBorrowRefs({ wallet, accounts: [], debtReserves: [] } as never)
  setPledgeableLps(wallet, null)
  // The chain read lists the wallet's own NFTs it has been handed, as chain.ts does.
  read.positions.mockImplementation(async () => (pledgeableLps(wallet).length ? [inWallet] : []))
})
afterEach(() => {
  // Unmount first: a session left mounted would read again when the next test hands over NFTs.
  cleanup()
  setChainBorrowRefs(null)
  setPledgeableLps(wallet, null)
  read.positions.mockReset()
})

// 17 Dec Sepolia run: the Loop card said "No USDC / USDT LP", then "Pledge LP" four seconds later, because the wallet's
// own LP NFTs arrive after the first read and nothing read again.
describe("useLoopSession and the wallet's own LP NFTs", () => {
  it("does not say there is no position before the wallet's NFTs are read, and lists them when they land", async () => {
    const { result } = renderHook(() => useLoopSession({ walletId: wallet }))
    act(() => result.current.hydrateMarkets([market]))
    await waitFor(() => expect(read.positions).toHaveBeenCalledTimes(1))
    // Read once with nothing found, the wallet's NFTs still loading: "no LP" is not known yet.
    expect(result.current.positions).toEqual([])
    expect(result.current.positionsLoaded).toBe(false)

    act(() => setPledgeableLps(wallet, [lp]))
    await waitFor(() => expect(result.current.positions).toEqual([inWallet]))
    expect(result.current.positionsLoaded).toBe(true)
    expect(read.positions).toHaveBeenCalledTimes(2)
  })

  it("settles on no position once the wallet's NFTs are read and there are none", async () => {
    const { result } = renderHook(() => useLoopSession({ walletId: wallet }))
    act(() => result.current.hydrateMarkets([market]))
    await waitFor(() => expect(read.positions).toHaveBeenCalledTimes(1))
    act(() => setPledgeableLps(wallet, []))
    await waitFor(() => expect(result.current.positionsLoaded).toBe(true))
    expect(result.current.positions).toEqual([])
  })

  it("does not read again when the same NFTs are handed over again", async () => {
    setPledgeableLps(wallet, [lp])
    const { result } = renderHook(() => useLoopSession({ walletId: wallet }))
    act(() => result.current.hydrateMarkets([market]))
    await waitFor(() => expect(result.current.positionsLoaded).toBe(true))
    const reads = read.positions.mock.calls.length
    act(() => setPledgeableLps(wallet, [{ ...(lp as object), valueUsd6: 1_981_000_000n } as never]))
    await new Promise((done) => setTimeout(done, 30))
    expect(read.positions.mock.calls.length).toBe(reads)
  })
})
