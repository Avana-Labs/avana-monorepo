import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"

const WALLET = "0x00000000000000000000000000000000000000aa"
const HASH = `0x${"ab".repeat(32)}`

vi.mock("@/convex/_generated/api", () => ({ api: { collateralMarkets: { listLite: "listLite" } } }))
vi.mock("@/app/lib/convex/use-fast-query", () => ({
  useFastQuery: () => [
    {
      slug: "pool",
      active: true,
      lpVault: "0x00000000000000000000000000000000000000c1",
      integrationKind: "uniswap-v2",
      chainId: 11155111,
      pool: `0x${"00".repeat(12)}00000000000000000000000000000000000000c2`,
    },
  ],
}))
vi.mock("@/app/lib/swap-system/use-convex-wallet-balances", () => ({ useWalletLpPositions: () => [], refreshWalletBalances: () => {} }))
vi.mock("@/app/lib/web3/wallet-gate", () => ({ useOptionalWalletGate: () => ({ active: true, activate: () => {} }) }))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (text: string) => text }) }))
vi.mock("@/app/lib/chain/public-client", () => ({ chainPublicClient: () => null }))
vi.mock("wagmi/actions", () => ({ getAccount: () => ({ address: WALLET }), watchAccount: () => () => {} }))
vi.mock("@/app/lib/web3/web3-provider", () => ({ wagmiConfig: {} }))

import { UniswapV2PositionActions } from "../UniswapV2PositionActions"

afterEach(() => {
  cleanup()
  window.localStorage.clear()
})

it("keeps Wrap locked after a reload while its send is still in flight", async () => {
  // The wrap this wallet sent before the page reloaded, not landed yet.
  window.localStorage.setItem(
    "avana.sends-in-flight",
    JSON.stringify([{ key: `tx:${HASH}:1`, page: window.location.pathname, chainId: 11155111, account: WALLET, hash: HASH }]),
  )
  render(<UniswapV2PositionActions marketId="pool" wallet={WALLET} />)
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "1" } })
  expect(await screen.findByText("Still pending. Check Activity for the result.")).toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Wrap LP tokens" })).toBeDisabled()
})
