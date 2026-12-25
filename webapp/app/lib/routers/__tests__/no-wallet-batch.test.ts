import { describe, expect, it } from "vitest"
import { viemRouterWallet } from "@/app/lib/borrow-system/chain-execution-viem"

// Zero wallet warnings on every action. Every multi-call wallet batch (EIP-5792
// `wallet_sendCalls`) made Uniswap Wallet warn "multiple transactions … could transfer assets", so no action may
// ever build one: each action is its signatures plus one transaction, as Uniswap's own app does.
describe("no wallet batch, ever", () => {
  it("the router wallet can only send one transaction or sign", () => {
    const client = {
      account: { address: "0x00000000000000000000000000000000000000aa" },
      chain: { id: 11155111 },
      sendTransaction: async () => "0x01",
      signTypedData: async () => "0x02",
    } as never
    expect(Object.keys(viemRouterWallet(client)).sort()).toEqual(["account", "chainId", "sendTransaction", "signTypedData"])
  })
})
