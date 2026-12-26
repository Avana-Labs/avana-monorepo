import { describe, expect, it } from "vitest"
import { encodeAbiParameters, pad, type Log } from "viem"
import { unwindReceiptFigures } from "@/app/components/action-page/loop-action-page-client"
import { tokensReceived } from "@/app/lib/loop-system/chain"

const WALLET = "0x00000000000000000000000000000000000000aa"
const GHO = "0x00000000000000000000000000000000000000c1"
const USDC = "0x00000000000000000000000000000000000000c2"
const WETH = "0x00000000000000000000000000000000000000c3"
const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"

const transfer = (token: string, to: string, value: bigint, tokenId = false): Log =>
  ({
    address: token,
    topics: [TRANSFER, pad("0x01"), pad(to as `0x${string}`), ...(tokenId ? [pad("0x05")] : [])],
    data: tokenId ? "0x" : encodeAbiParameters([{ type: "uint256" }], [value]),
  }) as unknown as Log

const market = {
  token0: { address: USDC, symbol: "USDC", decimals: 6, priceUsd: 1 },
  token1: { address: WETH, symbol: "WETH", decimals: 18, priceUsd: 2000 },
  debt: { address: GHO, symbol: "GHO", decimals: 18, priceUsd: 1, reserveId: "1", borrowApy: 0.05 },
} as never

describe("tokensReceived", () => {
  it("sums ERC-20 transfers to the wallet and leaves NFTs and others out", () => {
    const logs = [
      transfer(GHO, WALLET, 19_950_000_000_000_000_000n),
      transfer(GHO, "0x00000000000000000000000000000000000000bb", 5n),
      transfer(USDC, WALLET, 0n),
      transfer("0x00000000000000000000000000000000000000d9", WALLET, 0n, true),
    ]
    expect(tokensReceived(logs, WALLET)).toEqual([{ token: GHO, amount: 19_950_000_000_000_000_000n }])
  })
})

describe("unwindReceiptFigures", () => {
  const quote = { after: { collateralValueUsd: 1_552.11 } } as never

  it("states the chain's repaid debt, the debt left, its leverage and the tokens back", () => {
    const figures = unwindReceiptFigures(
      {
        totals: {
          liquidityChange: -1n,
          finalDebt: 783_970_000_000_000_000_000n,
          healthFactor: 0n,
          repaid: 584_480_000_000_000_000_000n,
          received: [{ token: GHO, amount: 19_950_000_000_000_000_000n }],
        },
      },
      market,
      quote,
    )
    expect(figures?.repaid).toBeCloseTo(584.48, 6)
    expect(figures?.debtAfter).toBeCloseTo(783.97, 6)
    expect(figures?.leverage).toBeCloseTo(1_552.11 / (1_552.11 - 783.97), 6)
    expect(figures?.received).toBe("19.95 GHO")
  })

  it("states the tokens kept after the fee, the figure the review's You receive shows", () => {
    const figures = unwindReceiptFigures(
      {
        totals: {
          liquidityChange: -1n,
          finalDebt: 0n,
          healthFactor: 0n,
          repaid: 584_480_000_000_000_000_000n,
          received: [{ token: GHO, amount: 19_950_000_000_000_000_000n }],
        },
      },
      market,
      { ...(quote as object), fees: [{ symbol: "GHO", amount: 1.95, usd: 1.95 }] } as never,
    )
    expect(figures?.received).toBe("18.00 GHO")
  })

  it("keeps the review's figures without the unwind's totals", () => {
    expect(unwindReceiptFigures({}, market, quote)).toBeNull()
    expect(
      unwindReceiptFigures({ totals: { liquidityChange: 1n, finalDebt: 1n, healthFactor: 1n } }, market, quote),
    ).toBeNull()
  })
})
