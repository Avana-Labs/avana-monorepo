import { renderToString } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"

const WALLET = "0x5f19000000000000000000000000000000000dc4"
const session = vi.hoisted(() => ({ wallet: null as string | null }))

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock("@/app/lib/web3/wallet-gate", () => ({
  useWalletGate: () => ({ active: false, activate: () => undefined }),
  loadWeb3Module: () => Promise.resolve(),
}))
vi.mock("@/app/lib/web3/get-started-intent", () => ({ useGetStarted: () => () => undefined }))
vi.mock("@/app/lib/siwe/use-siwe-auth", () => ({ useSiweToken: () => (session.wallet ? { wallet: session.wallet } : null) }))
vi.mock("@/app/lib/network-mode/client", () => ({ useDisplayedNetworkMode: () => "ethereum-sepolia" }))

import { WalletControl } from "../wallet-control"

describe("header wallet on the first paint", () => {
  it("draws the signed-in wallet the server knows, never Get Started first", () => {
    session.wallet = WALLET
    const html = renderToString(<WalletControl size="desktop" />)
    expect(html).not.toContain("Get Started")
    expect(html).toContain(WALLET)
  })

  it("draws Get Started for a visitor with no session", () => {
    session.wallet = null
    expect(renderToString(<WalletControl size="desktop" />)).toContain("Get Started")
  })
})
