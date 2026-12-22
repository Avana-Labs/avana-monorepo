import { render } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { api } from "@/convex/_generated/api"
import { getFunctionName } from "convex/server"

const watched: string[] = []
const client = {
  watchQuery: (ref: unknown, args: unknown) => {
    watched.push(`${getFunctionName(ref as never)} ${JSON.stringify(args)}`)
    return { onUpdate: () => () => undefined, localQueryResult: () => undefined }
  },
}
vi.mock("../siwe-convex-provider", () => ({ getSiweConvexClient: () => client }))
vi.mock("@/app/lib/network-mode/client", () => ({ useIsSandbox: () => false, useNetworkMode: () => "sepolia" }))
const WALLET = "0x00000000000000000000000000000000000000aa"
vi.mock("@/app/lib/siwe/use-siwe-auth", () => ({ useSiweAuth: () => ({ authedWallet: WALLET, isSignedIn: true }) }))

const { useTabRead } = await import("../tab-state")

function Screens() {
  // The reads a signed-in Portfolio page makes from its header, gate, fee sync, profile sync, chart and bell.
  useTabRead(api.wallet.membership.get, { wallet: WALLET })
  useTabRead(api.wallet.membership.get, { wallet: WALLET })
  useTabRead(api.wallet.profiles.getMine, {})
  useTabRead(api.wallet.profiles.getMine, {})
  useTabRead(api.onboarding.getOnboardingGateState, { wallet: WALLET, network: "sepolia" })
  useTabRead(api.wallet.positions.borrowAccountPointers, { wallet: WALLET })
  useTabRead(api.askAI.quota, {})
  useTabRead(api.wallet.notifications.list, { wallet: WALLET, limit: 100 })
  return null
}

describe("the tab's personal reads", () => {
  // COST BUDGET: eight personal reads from six screens open one live query.
  it("open one subscription between them", () => {
    watched.length = 0
    render(<Screens />)
    expect(new Set(watched)).toEqual(new Set([`wallet/tab:state ${JSON.stringify({ wallet: WALLET, network: "sepolia" })}`]))
  })

  it("read another wallet or other arguments on their own query", () => {
    watched.length = 0
    function Other() {
      useTabRead(api.wallet.positions.borrowAccountPointers, { wallet: "0x00000000000000000000000000000000000000bb" })
      useTabRead(api.wallet.notifications.list, { wallet: WALLET, limit: 5 })
      return null
    }
    render(<Other />)
    expect(watched.some((w) => w.startsWith("wallet/positions:borrowAccountPointers"))).toBe(true)
    expect(watched.some((w) => w.startsWith("wallet/notifications:list"))).toBe(true)
  })
})
