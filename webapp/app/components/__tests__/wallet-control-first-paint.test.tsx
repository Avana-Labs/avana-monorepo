import { renderToString } from "react-dom/server"
import { getAddress } from "viem"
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
import { AccountTrigger } from "../wallet-account-trigger"

describe("header wallet on the first paint", () => {
  it("draws the signed-in wallet the server knows, never Get Started first", () => {
    session.wallet = WALLET
    const html = renderToString(<WalletControl size="desktop" />)
    expect(html).not.toContain("Get Started")
    expect(html).toContain(getAddress(WALLET))
  })

  it("writes the address in one case on the server and in the browser: never lowercase first, then checksummed", () => {
    // The server's session wallet is lowercase; the wallet's own address is checksummed.
    const server = renderToString(<AccountTrigger size="desktop" address={WALLET} />)
    const browser = renderToString(<AccountTrigger size="desktop" address={getAddress(WALLET)} />)
    expect(server).toBe(browser)
    const checksummed = getAddress(WALLET)
    expect(server).toContain(`${checksummed.slice(0, 4)}…${checksummed.slice(-3)}`)
  })

  it("draws Get Started for a visitor with no session", () => {
    session.wallet = null
    expect(renderToString(<WalletControl size="desktop" />)).toContain("Get Started")
  })
})
