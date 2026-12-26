import { act, renderHook } from "@testing-library/react"
import type { ReactNode } from "react"
import { describe, expect, it, vi } from "vitest"
import { beginSend, endSend, holdSend, tieSend, type SendFollow, type SendTicket } from "@/app/lib/routers/held-send"
import type { UmbrellaDeployment } from "../deployment"

const WALLET = "0x00000000000000000000000000000000000000aa"
const HASH = `0x${"ab".repeat(32)}` as const
const at = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as `0x${string}`

const send = vi.hoisted(() => ({ land: () => {}, calls: 0, follow: {} as { follower?: { id: number } } }))
vi.mock("@/app/lib/siwe/use-siwe-auth", () => ({ useSiweToken: () => ({ wallet: WALLET }) }))
vi.mock("@/app/lib/web3/wallet-gate", () => ({ useWalletGate: () => ({ connect: () => undefined }), useWarmActionWallet: () => undefined }))
vi.mock("@/app/lib/routers/wallet-steps", () => ({ subscribeChainProgress: () => () => undefined }))
vi.mock("@/app/lib/intents/record-intent", () => ({ recordSubmittedIntent: async () => undefined }))
vi.mock("../chain", () => ({
  readUmbrellaMarketGroup: () => new Promise(() => undefined),
  readUmbrellaPosition: () => new Promise(() => undefined),
  sendUmbrellaAction: (
    _d: unknown,
    _a: unknown,
    _action: unknown,
    _amount: unknown,
    onSubmitted: (hash: string, step: string) => void,
    _price: unknown,
    follow: SendFollow,
  ) => {
    send.calls += 1
    send.follow = follow
    onSubmitted(HASH, "Stake")
    return new Promise((resolve) => (send.land = () => resolve({ hash: HASH })))
  },
}))

import { UmbrellaProvider, useUmbrella } from "../session"

const deployment = {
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
} as UmbrellaDeployment
const deployments = [deployment]
const wrapper = ({ children }: { children: ReactNode }) => <UmbrellaProvider deployments={deployments}>{children}</UmbrellaProvider>

describe("an Umbrella send still pending after the long wait", () => {
  it("stays in flight with its button locked, sends nothing twice, and lands as confirmed", async () => {
    const { result } = renderHook(() => useUmbrella(), { wrapper })
    let first: Promise<boolean> = Promise.resolve(false)
    await act(async () => {
      first = result.current.act(result.current.entries[0]!, "stake", 1n)
      await vi.waitFor(() => expect(send.calls).toBe(1))
    })
    let ticket: SendTicket | undefined
    act(() => {
      // The wallet the action sends with ties its send to the page's follower.
      expect(send.follow.follower).toBeDefined()
      tieSend({ hash: HASH }, send.follow.follower!)
      ticket = beginSend({ hash: HASH, chainId: 11155111, account: WALLET })
      expect(holdSend(ticket)).toBe(true)
    })
    expect(result.current.transaction).toMatchObject({ phase: "pending", hash: HASH, pending: true })
    expect(result.current.busy).toBe(true)
    expect(await result.current.act(result.current.entries[0]!, "stake", 1n)).toBe(false)
    expect(send.calls).toBe(1)

    await act(async () => {
      endSend(ticket!)
      send.land()
      expect(await first).toBe(true)
    })
    expect(result.current.transaction).toMatchObject({ phase: "confirmed", hash: HASH })
    expect(result.current.transaction).not.toHaveProperty("pending")
    expect(result.current.busy).toBe(false)
  })
})
