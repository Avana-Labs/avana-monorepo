import { describe, expect, it } from "vitest"
import {
  enrichBorrowRowWithAsset,
  enrichDetailTransactionRow,
  enrichPoolRowWithPair,
  formatWalletLabel,
  formatRelativeTime,
  mapBorrowSessionRows,
  mapLendSessionRows,
  mapUmbrellaActivityRows,
  mergeTransactionRows,
  scopedAssetKeysMatch,
} from "@/app/lib/detail-page/transaction-history"

describe("transaction-history helpers", () => {
  it("formats the canonical wallet address", () => {
    expect(formatWalletLabel("0x1234567890abcdef1234567890abcdef12345678")).toBe("0x1234…5678")
    expect(formatWalletLabel()).toBeUndefined()
  })

  it("formatRelativeTime returns compact labels", () => {
    const now = Date.now()
    expect(formatRelativeTime(new Date(now - 32_000).toISOString())).toMatch(/32s|32 sec/)
  })

  it("mergeTransactionRows dedupes by id with session first", () => {
    const merged = mergeTransactionRows(
      [{ id: "a", at: "", kind: "supply", amountLabel: "$1", txHashShort: "0x" }],
      [{ id: "a", at: "", kind: "borrow", amountLabel: "$2", txHashShort: "0x" }],
      [{ id: "b", at: "", kind: "repay", amountLabel: "$3", txHashShort: "0x" }],
    )
    expect(merged).toHaveLength(2)
    expect(merged[0]?.amountLabel).toBe("$1")
  })

  it("mergeTransactionRows lists every source newest first (#40)", () => {
    const row = (id: string, at: string) => ({ id, at, kind: "supply", amountLabel: "$1", txHashShort: "0x" })
    const merged = mergeTransactionRows(
      [row("old-session", "2026-12-06T10:00:00Z")],
      [row("hour-ago", "2026-12-16T09:00:00Z"), row("day-ago", "2026-12-15T10:00:00Z")],
      [row("seed", "2026-12-16T09:30:00Z")],
    )
    expect(merged.map((r) => r.id)).toEqual(["seed", "hour-ago", "day-ago", "old-session"])
  })

  it("mergeTransactionRows keeps the newest rows when it trims to the limit", () => {
    const row = (id: string, at: string) => ({ id, at, kind: "supply", amountLabel: "$1", txHashShort: "0x" })
    const merged = mergeTransactionRows(
      [row("old", "2026-12-01T00:00:00Z")],
      [row("new", "2026-12-16T00:00:00Z")],
      [],
      1,
    )
    expect(merged.map((r) => r.id)).toEqual(["new"])
  })

  it("mapLendSessionRows separates USD and token amounts", () => {
    const rows = mapLendSessionRows(
      [
        {
          id: "l1",
          marketId: "gho",
          kind: "deposit",
          amount: 1200,
          timestamp: Date.now() - 60_000,
          hash: "0xabc1234567890",
        } as never,
      ],
      "gho",
      "GHO",
      1,
      "0x1234567890abcdef1234567890abcdef12345678",
    )
    expect(rows[0]?.tokenSymbol).toBe("GHO")
    expect(rows[0]?.tokenAmountLabel).toBe("1,200.00")
    expect(rows[0]?.amountLabel).toBe("$1.20K")
    expect(rows[0]?.walletLabel).toBe("0x1234…5678")
  })

  // 22 Dec 2026: a Sandbox stake of 100 GHO in Umbrella was missing from the GHO Earn page's Activity History.
  it("mapUmbrellaActivityRows lists the wallet's Umbrella actions on the page's asset, newest first", () => {
    const now = Date.parse("2026-12-22T12:00:00Z")
    const item = (id: string, kind: string, marketSlug: string, amountUsd: number, minutesAgo: number, extra = {}) => ({
      id,
      product: "umbrella",
      kind,
      status: "success",
      amountUsd,
      marketSlug,
      hash: `0xsandbox${id}`,
      at: now - minutesAgo * 60_000,
      ...extra,
    })
    const rows = mapUmbrellaActivityRows({
      sandboxItems: [
        item("s1", "stake", "gho", 100, 30),
        item("s2", "startCooldown", "gho", 40, 10),
        item("s3", "stake", "usdc", 50, 5),
        item("s4", "deposit", "gho", 1, 20, { product: "lend" }),
        item("s5", "unstake", "gho", 20, 1, { status: "failed" }),
      ],
      marketId: "gho",
      assetSymbol: "GHO",
      // The engine's ledger is at GHO's $1 reference: 100 GHO staked is 100 GHO, valued at the page's live price.
      priceUsd: 0.998,
      walletAddress: "0x1234567890abcdef1234567890abcdef12345678",
      nowMs: now,
    })
    expect(rows.map((row) => [row.kind, row.tokenAmountLabel, row.amountLabel, row.timeLabel])).toEqual([
      ["cooldown", "40.00", "$39.92", "10m ago"],
      ["stake", "100.00", "$99.80", "30m ago"],
    ])
    expect(rows[1]).toMatchObject({ tokenSymbol: "GHO", walletLabel: "0x1234…5678", txHash: "0xsandboxs1" })
  })

  it("mapUmbrellaActivityRows names a chain Umbrella intent by its receipt's token, once per hash", () => {
    const now = Date.parse("2026-12-22T12:00:00Z")
    const hash = (n: number) => `0x${String(n).repeat(64)}`
    const intent = (n: number, kind: string, status = "confirmed") => ({
      chainId: 11155111,
      txHash: hash(n),
      kind,
      status,
      submittedAt: now - n * 60_000,
    })
    const rows = mapUmbrellaActivityRows({
      intents: [
        intent(1, "claimRewards"),
        intent(2, "stake"),
        intent(2, "stake"),
        intent(3, "stake", "pending"),
        intent(4, "stake"),
        intent(5, "deposit"),
        intent(6, "unstake"),
      ],
      hints: {
        [hash(1)]: { symbol: "GHO", amountLabel: "0.5 GHO" },
        [hash(2)]: { symbol: "GHO", amountLabel: "1,000 GHO" },
        [hash(3)]: { symbol: "GHO", amountLabel: "5 GHO" },
        [hash(4)]: { symbol: "USDC", amountLabel: "10 USDC" },
        [hash(5)]: { symbol: "GHO", amountLabel: "1 GHO" },
      },
      marketId: "ethereum-hub:gho",
      assetSymbol: "GHO",
      priceUsd: 1,
      nowMs: now,
    })
    expect(rows.map((row) => [row.kind, row.tokenAmountLabel, row.amountLabel])).toEqual([
      ["claim", "0.50", "$0.50"],
      ["stake", "1,000.00", "$1.00K"],
    ])
  })

  // 7 Dec 2026: a Sandbox Get LP ("addLiquidity") reached a pool's Activity History unnamed and broke the page.
  it("mapBorrowSessionRows leaves out a kind the table has no name for", () => {
    const item = (id: string, kind: string) =>
      ({ id, marketId: "pool-a", kind, executedAmountUsd6: 1_000_000n, timestamp: Date.now(), hash: "0xabc1234567" }) as never
    const rows = mapBorrowSessionRows([item("x", "addLiquidity"), item("y", "deposit")], "pool-a", undefined, "pool")
    expect(rows.map((row) => [row.id, row.kind])).toEqual([["y", "supply"]])
  })

  it("mapBorrowSessionRows maps borrow actions with token symbol", () => {
    const rows = mapBorrowSessionRows(
      [
        {
          id: "b1",
          marketId: "uni-v2:usdc",
          assetId: "uni-v2:usdc",
          kind: "borrow",
          executedAmountUsd6: 1_500_000_000n,
          timestamp: Date.now() - 120_000,
          hash: "0xdef1234567890",
        } as never,
      ],
      "uni-v2:usdc",
      "USDC",
      undefined,
      "0x1234567890abcdef1234567890abcdef12345678",
    )
    expect(rows[0]?.kind).toBe("borrow")
    expect(rows[0]?.tokenSymbol).toBe("USDC")
    expect(rows[0]?.walletLabel).toBe("0x1234…5678")
  })

  it("mapBorrowSessionRows splits sides: pool hides borrow/repay, asset keeps them", () => {
    const history = [
      {
        id: "d1",
        marketId: "bal-stable-sdai-usdc",
        kind: "deposit",
        executedAmountUsd6: 5_000_000n,
        timestamp: Date.now(),
        hash: "0xdep1234567890",
      },
      {
        id: "b1",
        marketId: "bal-stable-sdai-usdc",
        assetId: "bal-stable:gho",
        kind: "borrow",
        executedAmountUsd6: 10_000_000n,
        timestamp: Date.now(),
        hash: "0xbor1234567890",
      },
    ] as never[]
    const pool = mapBorrowSessionRows(history, "bal-stable-sdai-usdc", undefined, "pool")
    expect(pool.map((r) => r.kind)).toEqual(["supply"])
    const asset = mapBorrowSessionRows(history, "bal-stable:gho", "GHO", "asset")
    expect(asset.map((r) => r.kind)).toEqual(["borrow"])
  })

  it("enrichBorrowRowWithAsset adds symbol when missing", () => {
    const row = enrichBorrowRowWithAsset(
      { id: "1", at: "", kind: "supply", amountLabel: "+$1.2K", txHashShort: "0x" },
      "USDC",
    )
    expect(row.tokenSymbol).toBe("USDC")
  })

  it("enrichPoolRowWithPair adds paired token symbols", () => {
    const row = enrichPoolRowWithPair(
      { id: "1", at: "", kind: "supply", amountLabel: "$50K", txHashShort: "0x" },
      "WETH",
      "USDC",
      "12.4",
      "42.8K",
    )
    expect(row.tokenSymbol).toBe("WETH")
    expect(row.tokenSymbolSecondary).toBe("USDC")
    expect(row.token0AmountLabel).toBe("12.4")
    expect(row.token1AmountLabel).toBe("42.8K")
  })

  it("enrichDetailTransactionRow derives For amount from USD when convex row only has amountLabel", () => {
    const row = enrichDetailTransactionRow(
      { id: "1", at: "", kind: "supply", amountLabel: "$37.50K", tokenSymbol: "GHO", txHashShort: "0x" },
      { assetSymbol: "GHO" },
    )
    expect(row.tokenSymbol).toBe("GHO")
    expect(row.tokenAmountLabel).toBeTruthy()
    expect(row.tokenAmountLabel).not.toBe("37.50K")
  })

  it("scopedAssetKeysMatch treats gho and bal-stable:gho as the same asset", () => {
    expect(scopedAssetKeysMatch("gho", "bal-stable:gho")).toBe(true)
    expect(scopedAssetKeysMatch("bal-stable:gho", "bal-stable:gho")).toBe(true)
    expect(scopedAssetKeysMatch("uni-v2:gho", "bal-stable:gho")).toBe(false)
    expect(scopedAssetKeysMatch("bal-stable-sdai-usdc", "bal-stable:gho")).toBe(false)
  })
})

describe("formatRelativeTime against the chain's clock", () => {
  it("measures a block time from the given now, so a chain running ahead does not read as 1s ago", () => {
    const at = "2027-01-03T10:00:00.000Z"
    expect(formatRelativeTime(at, "EN", Date.parse("2027-01-03T10:05:00.000Z"))).toBe("5m ago")
  })
})
