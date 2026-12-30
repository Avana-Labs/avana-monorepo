import { act, renderHook } from "@testing-library/react"
import type { ReactNode } from "react"
import { UserRejectedRequestError } from "viem"
import { describe, expect, it, vi } from "vitest"
import { SEND_CANCELLED, SendCancelledError } from "@/app/lib/routers/send-messages"
import type { UmbrellaDeployment } from "../deployment"

const WALLET = "0x00000000000000000000000000000000000000aa"
const at = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as `0x${string}`

const send = vi.hoisted(() => ({ error: null as unknown }))
vi.mock("@/app/lib/siwe/use-siwe-auth", () => ({ useSiweToken: () => ({ wallet: WALLET }) }))
vi.mock("@/app/lib/web3/wallet-gate", () => ({ useWalletGate: () => ({ connect: () => undefined }), useWarmActionWallet: () => undefined }))
vi.mock("@/app/lib/intents/record-intent", () => ({ recordSubmittedIntent: async () => undefined }))
vi.mock("../chain", () => ({
  readUmbrellaMarketGroup: () => new Promise(() => undefined),
  readUmbrellaPosition: () => new Promise(() => undefined),
  sendUmbrellaAction: async () => {
    throw send.error
  },
}))

import { UmbrellaProvider, useUmbrella } from "../session"

const deployments = [{ chainId: 11155111, stakeToken: at(3), asset: at(6) } as UmbrellaDeployment]
const wrapper = ({ children }: { children: ReactNode }) => <UmbrellaProvider deployments={deployments}>{children}</UmbrellaProvider>

describe("an Umbrella send turned down in the wallet", () => {
  it.each([
    ["a rejection", Object.assign(new Error("x"), { cause: { code: 4001 } }), SEND_CANCELLED],
    ["a cancel of the sent transaction", new SendCancelledError(), SEND_CANCELLED],
    ["a failure", new Error("boom"), "The transaction failed."],
  ])("records %s as what it was", async (_name, error, expected) => {
    send.error = error
    const { result } = renderHook(() => useUmbrella(), { wrapper })
    await act(async () => {
      expect(await result.current.act(result.current.entries[0]!, "stake", 1n)).toBe(false)
    })
    expect(result.current.transaction).toMatchObject({ phase: "error", error: expected })
  })

  // A claim asks for the RewardsController's claim signature before its transaction: turning either down is a cancel.
  it.each([
    ["the claim signature", new UserRejectedRequestError(new Error("User rejected the request."))],
    ["the claim transaction", Object.assign(new Error("User denied transaction signature."), { code: 4001 })],
  ])("records a claim whose %s was turned down as cancelled", async (_name, error) => {
    send.error = error
    const { result } = renderHook(() => useUmbrella(), { wrapper })
    await act(async () => {
      expect(await result.current.act(result.current.entries[0]!, "claim")).toBe(false)
    })
    expect(result.current.transaction).toMatchObject({ action: "claim", phase: "error", error: SEND_CANCELLED })
  })
})
