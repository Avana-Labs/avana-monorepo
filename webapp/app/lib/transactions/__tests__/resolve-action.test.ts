import type { Address } from "viem"
import { describe, expect, it } from "vitest"
import { NATIVE_TOKEN, type DecodedAction } from "@/app/lib/transactions/decode-action"
import { resolveAction, type ReceiptReader } from "@/app/lib/transactions/resolve-action"

const WALLET: Address = "0x7000000000000000000000000000000000000001"
const SPOKE: Address = "0x2000000000000000000000000000000000000001"
const USDC: Address = "0x3000000000000000000000000000000000000001"
const WETH: Address = "0x3000000000000000000000000000000000000003"
const BROKEN: Address = "0x3000000000000000000000000000000000000009"
const ADAPTER: Address = "0x4000000000000000000000000000000000000001"
const LP_VAULT: Address = "0x4000000000000000000000000000000000000002"

const SYMBOLS: Record<string, [string, number]> = { [USDC]: ["USDC", 6], [WETH]: ["WETH", 18] }

/** A chain with two tokens, one Spoke reserve (USDC) and one LP market (WETH / USDC); BROKEN answers nothing. */
const reader = {
  readContract: async ({ address, functionName }: { address: Address; functionName: string }) => {
    if (functionName === "getReserve" && address === SPOKE) return { underlying: USDC }
    if (functionName === "LP_VAULT" && address === ADAPTER) return LP_VAULT
    if (functionName === "getMarket" && address === LP_VAULT) return { token0: WETH, token1: USDC }
    const known = SYMBOLS[address]
    if (!known) throw new Error("execution reverted")
    return functionName === "symbol" ? known[0] : known[1]
  },
} as unknown as ReceiptReader

const decoded = (partial: Partial<DecodedAction>): DecodedAction => ({
  kind: "transaction",
  wallet: WALLET,
  amounts: [],
  market: null,
  fees: [],
  nft: null,
  ...partial,
})

describe("resolveAction", () => {
  it("reads a Spoke reserve's underlying and names the Lend market by it", async () => {
    const resolved = await resolveAction(
      decoded({
        kind: "deposit",
        amounts: [{ source: { spoke: SPOKE, reserveId: 3n }, amount: 5_000_000n }],
        market: { kind: "spoke", spoke: SPOKE, reserveId: 3n },
      }),
      reader,
    )
    expect(resolved.amounts).toEqual([{ token: { address: USDC, symbol: "USDC", decimals: 6 }, amount: 5_000_000n }])
    expect(resolved.market).toEqual({ label: "USDC", pair: null, spoke: SPOKE })
  })

  it("names an LP market by its pool's two tokens", async () => {
    const resolved = await resolveAction(decoded({ kind: "borrow", market: { kind: "lp-market", adapter: ADAPTER, marketId: 7n } }), reader)
    expect(resolved.market).toEqual({ label: "WETH / USDC", pair: ["WETH", "USDC"], spoke: null })
  })

  it("names the native token without a read, and drops an amount whose token cannot be read", async () => {
    const resolved = await resolveAction(
      decoded({
        kind: "swap",
        amounts: [
          { source: { token: NATIVE_TOKEN }, amount: 10n ** 18n },
          { source: { token: BROKEN }, amount: 1n },
        ],
        market: { kind: "venue", name: "CoW Protocol" },
      }),
      reader,
    )
    expect(resolved.amounts).toEqual([{ token: { address: NATIVE_TOKEN, symbol: "ETH", decimals: 18 }, amount: 10n ** 18n }])
    expect(resolved.market).toEqual({ label: "CoW Protocol", pair: null, spoke: null })
  })
})
