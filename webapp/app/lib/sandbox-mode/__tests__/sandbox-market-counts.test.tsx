import { cleanup, render } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { BorrowPageHero } from "@/app/borrow/borrow-page-hero"
import { fetchBorrowPage } from "@/app/lib/data/providers/borrow"
import { fetchLendPage } from "@/app/lib/data/providers/lend"
import { groupBorrowRowsByPool } from "@/app/lib/detail-page/collateral-bands-server"
import { fetchLoopPage } from "@/app/lib/loop-system/data-server"
import {
  borrowPoolFilterItem,
  chainFilterId,
  EMPTY_MARKET_FILTERS,
  lendFilterItem,
  matchesMarketFilters,
  type FilterableItem,
} from "@/app/lib/markets/filters"
import { buildDefaultUmbrellaState, UMBRELLA_MARKET_ORDER } from "@sandbox/app/lib/umbrella-system/use-umbrella-session"

/**
 * C18: the markets every Sandbox page shows, per chain filter, read with the pages' own server data builders (the
 * Sandbox snapshot a Sandbox request reads) and their filter adapters. Before C3 (19735f4^) and after it the counts are
 * the same; they are pinned here, Solana included, so no change hides a Sandbox market without failing this test.
 *
 * Both builds count the same: a mainnet build, and a developer build (local chain ids, Ethereum enabled only), where
 * the Ethereum and Base filters used to hide every Sandbox market because its mainnet chain id was not this build's.
 */

const CHAINS = ["all", "ethereum", "base", "solana"] as const
type Chain = (typeof CHAINS)[number]
type ByChain = Record<Chain, number>

const BUILDS: Record<string, Record<string, string>> = {
  mainnet: {},
  developer: {
    NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID: "31337",
    NEXT_PUBLIC_AVANA_BASE_CHAIN_ID: "31338",
    NEXT_PUBLIC_AVANA_ENABLED_CHAINS: "ethereum",
  },
}

const PINNED = {
  // DAI and crvUSD Earn markets added (22 Dec).
  lend: { all: 33, ethereum: 33, base: 0, solana: 0 },
  lendFeatured: 1,
  borrowPools: { all: 80, ethereum: 35, base: 21, solana: 24 },
  borrowAssets: { all: 73, ethereum: 42, base: 16, solana: 15 },
  borrowTrending: 10,
  loop: { all: 20, ethereum: 20, base: 0, solana: 0 },
  loopFeatured: 6,
  umbrella: 3,
}

const filtersFor = (chain: Chain) => ({ ...EMPTY_MARKET_FILTERS, chains: chain === "all" ? [] : [chain] })
const byChain = (items: readonly FilterableItem[]): ByChain =>
  Object.fromEntries(CHAINS.map((chain) => [chain, items.filter((item) => matchesMarketFilters(item, filtersFor(chain))).length])) as ByChain

async function sandboxPageCounts() {
  const lend = await fetchLendPage()
  const borrow = await fetchBorrowPage()
  // The Borrow page groups its catalog by pool before it renders (app/borrow/page.tsx).
  const pools = await groupBorrowRowsByPool(borrow.poolCatalog)
  const poolItems = pools.map((pool) => ({ pool, item: borrowPoolFilterItem(pool) }))
  // The Borrowable tab lists the assets of the Spokes whose pools the filters show (borrow-workspace.tsx).
  const borrowAssets = Object.fromEntries(
    CHAINS.map((chain) => {
      const spokes = new Set(
        poolItems.filter(({ item }) => matchesMarketFilters(item, filtersFor(chain))).map(({ pool }) => pool.spoke.toLowerCase()),
      )
      return [chain, borrow.borrowableAssets.filter((asset) => spokes.has(String(asset.spokeId).toLowerCase())).length]
    }),
  ) as ByChain
  const loop = await fetchLoopPage()
  // The Loop table's chain select shows a row under the chain its chain id names (explore-loops-markets-table.tsx).
  const loopRows = Object.fromEntries(
    CHAINS.map((chain) => [chain, loop.rows.filter((row) => chain === "all" || chainFilterId(row.chainId) === chain).length]),
  ) as ByChain
  // The Sandbox Umbrella lists its markets in this order, those it has (sandbox-mode/umbrella-provider.tsx).
  const umbrellaState = buildDefaultUmbrellaState("c18")
  // /borrow's Trending carousel, drawn from the page's own data.
  const hero = render(<BorrowPageHero pageData={{ ...borrow, poolCatalog: pools }} />)
  const trending = new Set(
    Array.from(hero.container.querySelectorAll('a[href^="/borrow/collateral/"]')).map((link) => link.getAttribute("href")),
  ).size
  cleanup()
  return {
    counts: {
      lend: byChain(lend.assetGroups.flatMap((group) => group.rows).map((row) => lendFilterItem(row))),
      lendFeatured: lend.featuredGho ? 1 : 0,
      borrowPools: byChain(poolItems.map(({ item }) => item)),
      borrowAssets,
      borrowTrending: trending,
      loop: loopRows,
      loopFeatured: loop.featured.length,
      umbrella: UMBRELLA_MARKET_ORDER.filter((id) => umbrellaState.markets[id]).length,
    },
    poolItems,
  }
}

afterEach(() => vi.unstubAllEnvs())

describe("Sandbox markets on every page and chain (C18)", () => {
  it.each(Object.entries(BUILDS))("shows every Sandbox market on a %s build", async (_build, env) => {
    // A Sandbox request: with the rollout on and no request cookie, the server reads the Sandbox snapshot.
    vi.stubEnv("NEXT_PUBLIC_AVANA_SANDBOX_MODE", "1")
    for (const key of Object.keys(BUILDS.developer!)) vi.stubEnv(key, env[key] ?? "")
    const { counts, poolItems } = await sandboxPageCounts()
    expect(counts).toEqual(PINNED)

    // Every chain's markets add up to All Chains: no market is missing from every chain.
    for (const page of ["lend", "borrowPools", "loop"] as const) {
      const perChain = counts[page].ethereum + counts[page].base + counts[page].solana
      expect(perChain, page).toBe(counts[page].all)
    }
    // Every Solana pool shows under All Chains and under Solana.
    const solana = poolItems.filter(({ pool }) => pool.chain === "Solana")
    expect(solana).toHaveLength(PINNED.borrowPools.solana)
    for (const { pool, item } of solana) {
      expect(matchesMarketFilters(item, filtersFor("all")), pool.id).toBe(true)
      expect(matchesMarketFilters(item, filtersFor("solana")), pool.id).toBe(true)
    }
  }, 120_000)
})
