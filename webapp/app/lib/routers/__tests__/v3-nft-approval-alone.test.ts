import { describe, expect, it } from "vitest"
import { TRANSACTION_STEP, walletWindows, type WalletStep } from "../wallet-steps"

const nft: WalletStep = { kind: "approve", token: "0x0000000000000000000000000000000000000003", purpose: "nft", alone: true }
const fee: WalletStep = { kind: "approve", token: "0x0000000000000000000000000000000000000004" }

describe("a v3 position approval in its own window", () => {
  it("comes before the batch, which keeps the rest in one window", () => {
    expect(walletWindows([nft, fee, TRANSACTION_STEP], "atomic")).toEqual([
      nft,
      { kind: "transaction", batched: true, setup: [fee, TRANSACTION_STEP] },
    ])
  })

  it("leaves a lone router call unbatched after it", () => {
    expect(walletWindows([nft, TRANSACTION_STEP], "atomic")).toEqual([nft, TRANSACTION_STEP])
  })

  it("changes nothing for a wallet without batches", () => {
    expect(walletWindows([nft, fee, TRANSACTION_STEP], "sequential")).toEqual([nft, fee, TRANSACTION_STEP])
  })

  it("keeps one window when no step stands alone", () => {
    expect(walletWindows([fee, TRANSACTION_STEP], "atomic")).toEqual([
      { kind: "transaction", batched: true, setup: [fee, TRANSACTION_STEP] },
    ])
  })
})
