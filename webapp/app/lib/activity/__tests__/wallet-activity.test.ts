import { describe, expect, it } from "vitest"
import { mapWalletActivityRows, type WalletActivityRowLike } from "../wallet-activity"

const MARKETS = {
  "weth-usdc": { display: { name: "WETH / USDC", visuals: [{ symbol: "WETH" }, { symbol: "USDC" }] } },
}

const row = (over: Partial<WalletActivityRowLike>): WalletActivityRowLike => ({
  id: "31337:0xabc:1",
  at: "2026-11-16T12:00:00.000Z",
  kind: "borrow",
  amountUsd: 100,
  tokenAmountLabel: "100 USDC",
  tokenSymbol: "USDC",
  txHash: "0xabc",
  chainId: 31337,
  page: { scope: "pool", slug: "weth-usdc" },
  ...over,
})

describe("mapWalletActivityRows", () => {
  // Sepolia's 0x0cf3222c… borrowed 1 unit of USDC ($0.000000999) and showed as "Borrow <0.01 USDC
  // $0.00"; a loop's 1-unit refund read "repay 0.000001 USDC $0.00". Stored rows carry the USD figure the import set.
  it("leaves out a row worth more than nothing and less than a cent, and keeps a cent, a grant and an older row", () => {
    const rows = mapWalletActivityRows(
      [
        row({ id: "dust-borrow", kind: "borrow", amountUsd: 0.000000999, tokenAmountLabel: "0.000001 USDC" }),
        row({ id: "dust-repay", txHash: "0x1", kind: "repay", amountUsd: 0.000001, tokenAmountLabel: "0.000001 USDC" }),
        row({ id: "dust-deposit", txHash: "0x2", kind: "supply", amountUsd: 0.004, page: { scope: "lend", slug: "usdc" } }),
        row({ id: "cent", txHash: "0x3", kind: "borrow", amountUsd: 0.01, tokenAmountLabel: "0.01 USDC" }),
        row({ id: "grant", txHash: "0x4", kind: "grant", amountUsd: 0, tokenSymbol: "ETH", page: undefined }),
        row({ id: "older", txHash: "0x5", kind: "borrow", amountUsd: undefined, tokenAmountLabel: "0.000001 USDC" }),
      ],
      MARKETS,
    )
    expect(rows.map((entry) => entry.id)).toEqual(["cent", "grant", "older"])
  })

  it("maps a loop transaction to one pool row with its total borrowed, and an unwind to deleverage or close", () => {
    const rows = mapWalletActivityRows(
      [
        row({ id: "31337:0xabc:9", kind: "loop", amountUsd: 14_612.5, tokenAmountLabel: "14,612.5 GHO", tokenSymbol: "GHO" }),
        row({ id: "5", txHash: "0xdef", kind: "deleverage", amountUsd: 500, tokenAmountLabel: "500 GHO", tokenSymbol: "GHO" }),
        row({ id: "6", txHash: "0x123", kind: "close", amountUsd: 900, tokenAmountLabel: "900 GHO", tokenSymbol: "GHO" }),
      ],
      MARKETS,
    )
    expect(rows.map((r) => [r.product, r.kind, r.amountUsd, r.primaryLabel, r.marketId])).toEqual([
      ["pool", "loop", 14_612.5, "WETH / USDC", "weth-usdc"],
      ["pool", "deleverage", 500, "WETH / USDC", "weth-usdc"],
      ["pool", "close", 900, "WETH / USDC", "weth-usdc"],
    ])
    expect(rows[0]!.secondaryLabel).toContain("GHO")
  })

  it("shows a loop's own transaction once: the LP it removed on the way is not a second row", () => {
    const page = { scope: "pool" as const, slug: "usdc-usde" }
    const at = "2026-12-21T14:35:00Z"
    const tx = `0x${"7".repeat(64)}`
    const rows = mapWalletActivityRows([
      { id: "close", at, kind: "close", amountUsd: 1977.48, tokenAmountLabel: "1,977.48 USDC", tokenSymbol: "USDC", txHash: tx, chainId: 1, page },
      { id: "remove", at, kind: "withdraw", amountUsd: 2400, txHash: tx, chainId: 1, page },
      { id: "other", at, kind: "withdraw", amountUsd: 10, txHash: `0x${"8".repeat(64)}`, chainId: 1, page },
    ])
    expect(rows.map((row) => row.id)).toEqual(["close", "other"])
  })

  it("names a faucet grant by what it sent", () => {
    const rows = mapWalletActivityRows([
      { id: "g1", at: "2026-12-21T14:35:00Z", kind: "grant", tokenAmountLabel: "0.05 ETH", tokenSymbol: "ETH", chainId: 1 },
      { id: "g2", at: "2026-12-21T14:35:00Z", kind: "grant", tokenSymbol: "USDC/DAI LP", amountUsd: 2000, chainId: 1 },
    ])
    expect(rows.map((row) => [row.primaryLabel, row.amountUsd, row.tokenAmountLabel])).toEqual([
      ["ETH", undefined, "0.05 ETH"],
      ["USDC / DAI LP", 2000, undefined],
    ])
  })

  it("maps pool-page events to borrow rows with the session mapper's kinds, signs and labels", () => {
    const rows = mapWalletActivityRows(
      [
        row({}),
        row({ id: "2", kind: "repay", amountUsd: 40 }),
        row({ id: "3", kind: "supply", amountUsd: 900, tokenSymbol: "WETH/USDC" }),
        row({ id: "4", kind: "withdraw", amountUsd: 300 }),
      ],
      MARKETS,
    )
    const pool = rows[2]!.primaryLabel
    expect(rows.map((r) => [r.product, r.kind, r.amountUsd, r.primaryLabel, r.secondaryLabel, r.marketId])).toEqual([
      ["borrow", "borrow", -100, "USDC", `via ${pool}`, "usdc"],
      ["borrow", "repay", 40, "USDC", `via ${pool}`, "usdc"],
      ["borrow", "pledge", 900, pool, "", "weth-usdc"],
      ["borrow", "withdraw", -300, pool, "", "weth-usdc"],
    ])
    expect(rows[0]).toMatchObject({ status: "confirmed", txHash: "0xabc", at: "2026-11-16T12:00:00.000Z" })
  })

  // Liquidity added to a pledged LP is filed under its pool as "add": no kind mapped it, so the Increase left Activity
  // once it was indexed.
  it("maps liquidity added to a pledged LP to its Increase row on the pool", () => {
    const rows = mapWalletActivityRows([row({ id: "5", kind: "add", amountUsd: 250, tokenSymbol: "WETH/USDC" })], MARKETS)
    expect(rows.map((r) => [r.product, r.kind, r.amountUsd, r.marketId, r.txHash])).toEqual([["borrow", "addCollateral", 250, "weth-usdc", "0xabc"]])
  })

  it("maps Lend-page supplies and withdrawals to lend rows and leaves out asset-page copies and Lend-page borrows", () => {
    const rows = mapWalletActivityRows([
      row({
        kind: "supply",
        amountUsd: 1500,
        tokenAmountLabel: "1,500 USDC",
        page: { scope: "lend", slug: "usdc-core" },
      }),
      row({ id: "2", kind: "borrow", page: { scope: "lend", slug: "usdc-core" } }),
      row({ id: "3", kind: "borrow", page: { scope: "asset", slug: "usdc" } }),
      row({ id: "4", page: undefined }),
    ])
    expect(rows).toEqual([
      {
        id: "31337:0xabc:1",
        at: "2026-11-16T12:00:00.000Z",
        product: "lend",
        kind: "supply",
        status: "confirmed",
        amountUsd: 1500,
        primaryLabel: "USDC",
        secondaryLabel: "1,500.00 USDC",
        txHash: "0xabc",
        marketId: "usdc-core",
      },
    ])
  })

  it("maps older rows without a USD value to their token amount, on Lend and borrow rows alike", () => {
    const rows = mapWalletActivityRows(
      [
        row({
          kind: "supply",
          amountUsd: undefined,
          tokenAmountLabel: "1,500.0135 USDC",
          page: { scope: "lend", slug: "usdc-core" },
        }),
        row({ id: "2", kind: "borrow", amountUsd: undefined, tokenAmountLabel: "250 USDC" }),
        row({ id: "3", kind: "repay", amountUsd: undefined, tokenAmountLabel: undefined, tokenSymbol: undefined }),
      ],
      MARKETS,
    )
    expect(rows.map((r) => [r.kind, r.amountUsd, r.tokenAmountLabel])).toEqual([
      ["supply", undefined, "1,500.00 USDC"],
      ["borrow", undefined, "250.00 USDC"],
      ["repay", undefined, undefined],
    ])
    expect(rows.every((r) => !("amountUsd" in r))).toBe(true)
  })
})
