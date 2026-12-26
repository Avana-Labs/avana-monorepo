import { renderHook } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { saveDeviceCopy } from "@/app/lib/chain/device-copy"
import type { UmbrellaDeployment } from "../deployment"

const WALLET = "0x00000000000000000000000000000000000000aa"
const at = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as `0x${string}`

vi.mock("@/app/lib/siwe/use-siwe-auth", () => ({ useSiweToken: () => ({ wallet: WALLET }) }))
vi.mock("@/app/lib/web3/wallet-gate", () => ({ useWalletGate: () => ({ connect: () => undefined }), useWarmActionWallet: () => undefined }))
vi.mock("@/app/lib/routers/wallet-steps", () => ({ subscribeChainProgress: () => () => undefined }))
// The chain read never answers in these tests: what shows comes from this device's copy.
vi.mock("../chain", () => ({
  readUmbrellaMarketGroup: () => new Promise(() => undefined),
  readUmbrellaPosition: () => new Promise(() => undefined),
}))

import { UmbrellaProvider, useUmbrella } from "../session"

const deployment: UmbrellaDeployment = {
  chainId: 11155111,
  version: "1",
  umbrella: at(1),
  rewardsController: at(2),
  stakeToken: at(3),
  tokenizationSpoke: at(4),
  hub: at(5),
  asset: at(6),
  assetId: 1,
  spoke: at(7),
  riskModule: at(8),
  debtReserveId: 1,
  offsetWallet: at(9),
}
const ID = `${deployment.chainId}:${deployment.stakeToken.toLowerCase()}`
const deployments = [deployment]
const wrapper = ({ children }: { children: ReactNode }) => <UmbrellaProvider deployments={deployments}>{children}</UmbrellaProvider>

afterEach(() => window.localStorage.clear())

describe("Umbrella page after a refresh", () => {
  it("shows the markets and stake this device last read while the chain is read again", () => {
    saveDeviceCopy("umbrella-page", WALLET, [{ id: ID, market: { symbol: "USDC", priceUsd8: 100000000n }, position: { staked: 5n, rewards: [] } }])
    const { result } = renderHook(() => useUmbrella(), { wrapper })
    expect(result.current.loaded).toBe(true)
    expect(result.current.entries[0]?.market).toMatchObject({ symbol: "USDC", priceUsd8: 100000000n })
    expect(result.current.entries[0]?.position).toMatchObject({ staked: 5n })
    // Shown, not acted on: the actions wait for the chain read.
    expect(result.current.live).toBe(false)
  })

  it("waits for the chain on a first visit", () => {
    const { result } = renderHook(() => useUmbrella(), { wrapper })
    expect(result.current.loaded).toBe(false)
    expect(result.current.entries[0]?.market).toBeUndefined()
  })
})
