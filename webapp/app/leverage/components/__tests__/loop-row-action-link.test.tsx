import type { AnchorHTMLAttributes } from "react"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

const router = vi.hoisted(() => ({ push: vi.fn() }))
// The wallet's open loops, one per pool the test names; none for a guest.
const held = vi.hoisted(() => ({ session: null as unknown }))
vi.mock("@/app/lib/avana-session/avana-sessions-context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/avana-session/avana-sessions-context")>()),
  useLoopSessionContextOptional: () => held.session,
}))
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/leverage",
  useRouter: () => ({ push: router.push, replace: vi.fn(), prefetch: vi.fn() }),
}))
vi.mock("next/link", () => ({
  default: ({
    prefetch: _prefetch,
    transitionTypes: _transitionTypes,
    ...props
  }: AnchorHTMLAttributes<HTMLAnchorElement> & { prefetch?: unknown; transitionTypes?: unknown }) => <a {...props} />,
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (text: string) => text }) }))
// The row's "..." menu drawn as plain links, so each item's address can be read.
vi.mock("@/app/components/row-more-menu", () => ({
  RowMoreMenu: ({ items }: { items: ReadonlyArray<{ label: string; href: string }> }) => (
    <span>
      {items.map((item) => (
        <a key={item.label} href={item.href} data-menu-item={item.label}>
          {item.label}
        </a>
      ))}
    </span>
  ),
}))

import { resolveSnapshotQuery } from "@sandbox/app/lib/sandbox-data/snapshot-resolver"
import { sandboxLoopMarkets } from "@/app/lib/sandbox-mode/loop-markets"
import { buildLoopPageData } from "@/app/lib/loop-system/read-model"
import type { LoopMarketRow } from "@/app/lib/loop-system/types"
import { installMarketAddresses, knownMarketHref, marketHref } from "@/app/lib/market-address/book"
import { chainMarketAddresses } from "@/app/lib/market-address/chain-addresses"
import { ExploreLoopsMarketsTable, loopMarketIdOf, loopRowMarketId } from "../explore-loops-markets-table"
import { actionOfHref } from "@/app/lib/action-system/contracts"
import { actionLinkState } from "@/app/lib/action-system/action-links"

afterEach(() => {
  cleanup()
  held.session = null
})

/** A wallet holding an open loop in each of these pools. */
function holdLoopsIn(poolSlugs: readonly (string | undefined)[]) {
  held.session = {
    positionsLoaded: true,
    positions: [...new Set(poolSlugs)].map((slug) => ({
      id: `loop-${slug}`,
      marketSlug: slug,
      unpledged: false,
      collateralValueUsd: 2_000,
      debtValueUsd: 1_000,
    })),
  }
}

const marketOf = (url: string, action: string) => {
  expect(actionOfHref(url)?.kind).toBe(action)
  return actionLinkState(url)?.market ?? ""
}

/** The markets each row's Loop button, and its Deleverage and Close menu items, open, in row order. */
function rowActionMarkets(rows: LoopMarketRow[]): { loop: string[]; deleverage: string[]; close: string[] } {
  router.push.mockClear()
  const { container } = render(<ExploreLoopsMarketsTable rows={rows} pageSize={rows.length} />)
  const buttons = screen.getAllByRole("button", { name: "Leverage" })
  expect(buttons).toHaveLength(rows.length)
  for (const button of buttons) fireEvent.click(button)
  const menu = (label: string, action: string) =>
    [...container.querySelectorAll(`a[data-menu-item="${label}"]`)].map((link) => marketOf(link.getAttribute("href")!, action))
  return {
    loop: router.push.mock.calls.map(([url]) => marketOf(String(url), "loop")),
    deleverage: menu("Deleverage", "deleverage"),
    close: menu("Close", "close"),
  }
}

function expectEveryActionOpens(rows: LoopMarketRow[], ids: readonly string[]) {
  holdLoopsIn(rows.map((row) => row.poolSlug))
  const opened = rowActionMarkets(rows)
  for (const list of [opened.loop, opened.deleverage, opened.close]) {
    expect(list).toHaveLength(rows.length)
    expect([...list].sort()).toEqual([...ids].sort())
    for (const id of list) expect(knownMarketHref("loop", id), id).not.toBeNull()
  }
}

describe("each Loop list row's action opens a loop market the app knows", () => {
  it("on Sandbox, for all 20 rows", async () => {
    const snapshot = await resolveSnapshotQuery("markets:listMultiplyMarketSnapshots")
    const rows = buildLoopPageData(sandboxLoopMarkets(Array.isArray(snapshot) ? snapshot : [])).rows
    expect(rows).toHaveLength(20)
    for (const row of rows) {
      const id = loopRowMarketId(row)
      expect(knownMarketHref("loop", id), id).toBe(row.href)
      // A row without its id still finds the market from its readable page link.
      expect(loopMarketIdOf(row.href)).toBe(id)
    }
    expectEveryActionOpens(rows, rows.map((row) => row.marketId!))
  })

  it("on Sepolia, from the readable address alone", () => {
    const SEPOLIA = 11155111
    const loops = [
      { id: "sepolia-market-9-1--usdc", chainId: SEPOLIA, poolSlug: "sepolia-market-9-1", token0: { symbol: "GHO" }, token1: { symbol: "USDC" }, debt: { symbol: "USDC" } },
      { id: "sepolia-market-9-2--usdt", chainId: SEPOLIA, poolSlug: "sepolia-market-9-2", token0: { symbol: "WETH" }, token1: { symbol: "USDT" }, debt: { symbol: "USDT" } },
    ]
    const rows = [
      { scope: "pool", slug: "sepolia-market-9-1", chainId: SEPOLIA, symbol: "GHO / USDC", spokeId: "0x91", spokeName: "Uniswap v4 Loop Stable" },
      { scope: "pool", slug: "sepolia-market-9-2", chainId: SEPOLIA, symbol: "WETH / USDT", spokeId: "0x92", spokeName: "Uniswap v4 Loop Blue-Chip" },
    ]
    installMarketAddresses(chainMarketAddresses(rows, loops))
    const listRows: LoopMarketRow[] = loops.map((loop) => ({
      href: marketHref("loop", loop.id),
      poolSlug: loop.poolSlug,
      protocol: `${loop.token0.symbol} / ${loop.token1.symbol}`,
      protocolIconSymbol: loop.token0.symbol,
      token0Symbol: loop.token0.symbol,
      token1Symbol: loop.token1.symbol,
      fee: "StablePair",
      asset: loop.debt.symbol,
      borrowApy: "5.00%",
      kind: "Loop",
      apy: "12.30%",
      apyLabel: "Net APY",
      collateralFactor: 0.8,
    }))
    expect(listRows.map((row) => row.href)).toEqual([
      "/leverage/sepolia/uniswap-v4-loop-stable/gho-usdc?borrow=usdc",
      "/leverage/sepolia/uniswap-v4-loop-blue-chip/weth-usdt?borrow=usdt",
    ])
    expectEveryActionOpens(listRows, loops.map((loop) => loop.id))
  })
})

describe("a Loop row's menu with no open loop", () => {
  it("offers no Deleverage or Close to a guest or a wallet holding no loop there", async () => {
    const snapshot = await resolveSnapshotQuery("markets:listMultiplyMarketSnapshots")
    const rows = buildLoopPageData(sandboxLoopMarkets(Array.isArray(snapshot) ? snapshot : [])).rows.slice(0, 3)
    const { container } = render(<ExploreLoopsMarketsTable rows={rows} pageSize={rows.length} />)
    expect(container.querySelectorAll('a[data-menu-item="Deleverage"], a[data-menu-item="Close"]')).toHaveLength(0)
    expect(container.querySelectorAll('a[data-menu-item="View details"]')).toHaveLength(rows.length)
    cleanup()
    holdLoopsIn([rows[0]!.poolSlug])
    const opened = render(<ExploreLoopsMarketsTable rows={rows} pageSize={rows.length} />).container
    const heldRows = rows.filter((row) => row.poolSlug === rows[0]!.poolSlug).length
    expect(opened.querySelectorAll('a[data-menu-item="Deleverage"]')).toHaveLength(heldRows)
    expect(opened.querySelectorAll('a[data-menu-item="Close"]')).toHaveLength(heldRows)
  })
})
