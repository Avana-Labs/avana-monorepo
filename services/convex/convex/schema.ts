// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Convex tables. A chain has several Hubs; every row names its Hub (or, for a market, its CDP Spoke and Hub). Chain
// numbers are stored once, at the narrowest scope that owns them, keyed as the indexer keys them: a Hub asset's
// totals only in `hubAssets`, a Spoke's draw on it only in `hubAssetSpokes`, a CDP reserve's
// flags only in `spokeReserves`, a market's figures only in `markets`. Every page that shows one of them reads that
// row, so the Lend page and the Borrow pages cannot disagree. Integers are decimal strings (base units, RAY rates,
// 8-decimal USD), exactly as read on chain; the queries convert them for display.

import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { storedPreferenceFields } from "./lib/preferences.ts";
import { pageMarketsValidator, sandboxSnapshotValidator } from "./lib/askAI/sandboxSnapshot.ts";

/** Lower-case hex address; per-wallet writers store wallets through `normalizeWallet` (lib/wallet.ts). */
const address = v.string();
const hex = v.string();
const dec = v.string();

/** The block a row was read at; every row of one refresh carries the same one. */
const read = { blockNumber: dec, updatedAt: v.number() };

/** One market's sums over its positions (`marketRiskTotals`): accounts and collateral below a health factor of 1.10, all debt and theirs. */
const riskSums = { positions: v.number(), walletsAtRisk: v.number(), collateralAtRiskUsd8: dec, debtUsd8: dec, atRiskDebtUsd8: dec };

export default defineSchema({
  /**
   * Per chain: the addresses the sampler reads and the RPC/explorer settings, from the verified release manifest
   * (`deployments:setFromManifest`): Hubs, Spokes, each integration's core stack, the markets (two per
   * pool) and the debt reserves.
   */
  deployments: defineTable({
    chainId: v.number(),
    chainSlug: v.string(),
    hubs: v.array(v.object({ address, label: v.string(), tier: v.number() })),
    lendSpokes: v.array(address),
    /** Each CDP Spoke with its home Hub (absent for a Spoke with no market yet). */
    cdpSpokes: v.array(v.object({ address, hub: v.optional(address) })),
    accessManager: v.optional(address),
    /** One core stack per AMM integration. */
    integrations: v.optional(
      v.array(v.object({ integrationId: v.number(), kind: v.string(), lpVault: address, riskModule: address, liquidationModule: address, aaveAdapter: address, flashloanRepay: address })),
    ),
    /** The manifest's markets, two per pool. */
    markets: v.optional(
      v.array(
        v.object({
          marketId: dec,
          integrationId: v.number(),
          kind: v.union(v.literal("full-range"), v.literal("custom-range")),
          name: v.string(),
          pool: hex,
          spoke: address,
          hub: address,
          vaultToken: address,
          lpOracle: address,
          reserveId: dec,
          tokens: v.array(address),
        }),
      ),
    ),
    debtReserves: v.optional(v.array(v.object({ spoke: address, reserveId: dec, fixedPrice: v.boolean() }))),
    /** The Avana fee recipient (the manifest's `feeRecipient`): the front-end fee's destination. */
    feeRecipient: v.optional(address),
    explorerUrl: v.string(),
    /** Chainlink native/USD feed (8 decimals) used to value gas. */
    nativeUsdFeed: address,
    release: v.string(),
    /** Each Spoke's oracle, for the About card. */
    spokeOracles: v.optional(v.array(v.object({ spoke: address, oracle: address }))),
    /** The manifest's `external` list: third-party contracts (swap venues, tokens, feeds) by group and name. */
    external: v.optional(v.array(v.object({ group: v.string(), name: v.string(), address, standIn: v.boolean() }))),
    /** The manifest's `pools` the swap provider routes through (v3 and v4), addresses lowercased (lib/swapContracts.ts). */
    swapPools: v.optional(
      v.array(
        v.union(
          v.object({ venue: v.literal("uniswap-v4"), currency0: address, currency1: address, fee: v.number(), tickSpacing: v.number(), hooks: address }),
          v.object({ venue: v.literal("uniswap-v3"), token0: address, token1: address, fee: v.number() }),
        ),
      ),
    ),
    /** The manifest's `routers` (step 13): every app action is one call to one of them, with Permit2 for its pulls. */
    routers: v.optional(v.object({ borrowRouter: address, actionRouter: address, permit2: address })),
    // The manifest's price feeds with their heartbeats (markets[].feeds, debtReserves[].feeds): a price older than its
    // feed's heartbeat is stale. Absent before a manifest that lists them.
    feeds: v.optional(v.array(v.object({ feed: address, heartbeatSeconds: v.number() }))),
    /** The manifest's Aave governance executor (`roles.aaveGovernanceExecutor`): checked as the price-source role holder (oracle.ts). */
    aaveGovernanceExecutor: v.optional(address),
  }).index("by_chain", ["chainId"]),

  /** One row per (chain, Hub): label, tier, its Lend and CDP Spokes and lend assets. Its totals are its `hubAssets`. */
  hubs: defineTable({
    chainId: v.number(),
    hub: address,
    slug: v.string(),
    label: v.union(v.null(), v.string()),
    tier: v.number(),
    assetCount: v.number(),
    lendAssetIds: v.array(dec),
    lendSpokes: v.array(address),
    cdpSpokes: v.array(address),
    ...read,
  })
    .index("by_key", ["chainId", "hub"])
    .index("by_slug", ["slug"]),

  hubAssets: defineTable({
    chainId: v.number(),
    hub: address,
    assetId: dec,
    slug: v.string(),
    underlying: address,
    decimals: v.number(),
    priceUsd8: dec,
    // When the oracle's price read has been failing: `priceUsd8` is the last good price, stale since this time (ms).
    priceStaleSince: v.optional(v.number()),
    added: dec,
    addedShares: dec,
    drawn: dec,
    premium: dec,
    owed: dec,
    liquidity: dec,
    deficit: dec,
    accruedFees: dec,
    drawnIndexRay: dec,
    drawnRateRay: dec,
    supplyRateRay: dec,
    utilizationBps: v.number(),
    liquidityFeeBps: v.number(),
    feeReceiver: address,
    rateCurve: v.union(
      v.null(),
      v.object({ optimalUsageBps: v.number(), baseDrawnRateBps: v.number(), rateGrowthBeforeOptimalBps: v.number(), rateGrowthAfterOptimalBps: v.number() }),
    ),
    lend: v.object({ spoke: address, reserveId: dec, paused: v.boolean(), frozen: v.boolean() }),
    lendReserves: v.array(v.object({ spoke: address, reserveId: dec, paused: v.boolean(), frozen: v.boolean() })),
    timestamp: v.number(),
    ...read,
  })
    .index("by_key", ["chainId", "hub", "assetId"])
    .index("by_hub", ["chainId", "hub"])
    .index("by_slug", ["slug"])
    .index("by_chain_underlying", ["chainId", "underlying"]),

  hubAssetSpokes: defineTable({
    chainId: v.number(),
    hub: address,
    assetId: dec,
    spoke: address,
    kind: v.union(v.literal("lend"), v.literal("cdp"), v.literal("feeReceiver"), v.literal("other")),
    homeHub: address,
    added: dec,
    addedShares: dec,
    owed: dec,
    drawnShares: dec,
    premiumShares: dec,
    deficit: dec,
    addCap: dec,
    drawCap: dec,
    active: v.boolean(),
    halted: v.boolean(),
    ...read,
  })
    .index("by_asset", ["chainId", "hub", "assetId"])
    .index("by_key", ["chainId", "hub", "assetId", "spoke"]),

  spokeReserves: defineTable({
    chainId: v.number(),
    spoke: address,
    reserveId: dec,
    slug: v.string(),
    hub: address,
    assetId: dec,
    asset: address,
    decimals: v.number(),
    debtPrice: dec,
    // When the oracle's price read has been failing: `debtPrice` is the last good price, stale since this time (ms).
    priceStaleSince: v.optional(v.number()),
    fixedPrice: v.boolean(),
    paused: v.boolean(),
    frozen: v.boolean(),
    borrowable: v.boolean(),
    ...read,
  })
    .index("by_key", ["chainId", "spoke", "reserveId"])
    .index("by_slug", ["slug"])
    .index("by_spoke", ["chainId", "spoke"])
    .index("by_asset", ["chainId", "hub", "assetId"]),

  markets: defineTable({
    chainId: v.number(),
    marketId: dec,
    slug: v.string(),
    /** Each pool has two markets: "full-range" (exact full-range ticks) and "custom-range" (positions inside the band). */
    kind: v.union(v.literal("full-range"), v.literal("custom-range")),
    /** `RiskModule.getMarket(marketId).active`. */
    active: v.boolean(),
    /** The bytes32 pool key (a v3/Slipstream pool address left-padded, or a v4 PoolId). */
    pool: hex,
    tokens: v.array(address),
    tokenDecimals: v.array(v.number()),
    /** The band, fixed for life. */
    bandLower: v.number(),
    bandUpper: v.number(),
    /** The band again under the names the web app's balance reader still uses; removed with the web app's step. */
    tickLower: v.number(),
    tickUpper: v.number(),
    /** The integration kind as bytes32 (`keccak256("AERODROME_SLIPSTREAM")`, `"UNISWAP_V3"` or `"UNISWAP_V4"`), for the same reader. */
    ammProtocol: hex,
    integrationId: v.number(),
    vaultToken: address,
    vaultDecimals: v.number(),
    unitDecimals: v.number(),
    name: v.string(),
    symbol: v.string(),
    lpOracle: address,
    hub: address,
    spoke: address,
    reserveId: dec,
    hubAssetId: dec,
    acceptedPrice: dec,
    /** False while the LPOracle refuses to price (a stale or invalid feed leg). */
    priceAvailable: v.boolean(),
    tokenPricesUsd8: v.optional(v.array(dec)),
    suppliedUnits: dec,
    suppliedUsd8: dec,
    /** The Hub's add cap of the vault token for the market's Spoke, whole vault tokens (`Hub.getSpoke(assetId, spoke).addCap`). */
    addCap: v.optional(dec),
    /** The RiskModule's LTV, the same for both markets of a pool. */
    ltvBps: v.number(),
    collateralFactorBps: v.number(),
    maxLiquidationBonusBps: v.number(),
    liquidationFeeBps: v.number(),
    collateralRiskBps: v.number(),
    /** The vault-token reserve's flags on its Spoke: a depegged Stable or Correlated market is frozen. */
    paused: v.boolean(),
    frozen: v.boolean(),
    liquidation: v.union(
      v.null(),
      v.object({ targetHealthFactorWad: dec, healthFactorForMaxBonusWad: dec, liquidationBonusFactorBps: v.number() }),
    ),
    /** Each debt reserve of the market's Spoke with the market's borrow rate. */
    borrow: v.array(v.object({ reserveId: dec, borrowRateRay: dec })),
    ...read,
  })
    .index("by_key", ["chainId", "integrationId", "marketId"])
    .index("by_slug", ["slug"])
    .index("by_spoke", ["chainId", "spoke"]),

  /** Debt one market backs in one debt reserve, from the latest closed hourly bucket of the indexer's series. */
  marketReserveDebt: defineTable({
    chainId: v.number(),
    /** With `marketId`, the market: each integration's RiskModule numbers its own markets. */
    integrationId: v.number(),
    marketId: dec,
    spoke: address,
    reserveId: dec,
    debt: dec,
    borrowers: v.number(),
    ...read,
  })
    .index("by_market", ["chainId", "integrationId", "marketId"])
    .index("by_reserve", ["chainId", "spoke", "reserveId"]),

  /** One account's collateral and debt value, from the latest daily sample: borrower lists and at-risk counts. */
  positions: defineTable({
    chainId: v.number(),
    spoke: address,
    proxy: address,
    /** The account's wallet (`accounts`), set at write; absent only on rows written before the account was known. */
    wallet: v.optional(address),
    integrationId: v.number(),
    marketId: dec,
    collateralUnits: dec,
    collateralUsd8: dec,
    debtUsd8: dec,
    ...read,
  })
    .index("by_key", ["chainId", "spoke", "proxy"])
    .index("by_market", ["chainId", "integrationId", "marketId"])
    .index("by_wallet", ["wallet"]),

  /**
   * Per market, the sums over its `positions` that the risk score and the liquidation card read (lib/riskTotals.ts), so
   * neither reads every position. The import moves them with each position it writes. `collateralFactorBps` is the
   * factor the sums were computed with, absent until the first rebuild ends: a row with another factor than the
   * market's is out of date, and `rebuild` then recomputes it page by page (`through`: the last position read, by
   * creation time).
   */
  marketRiskTotals: defineTable({
    chainId: v.number(),
    integrationId: v.number(),
    marketId: dec,
    collateralFactorBps: v.optional(v.number()),
    ...riskSums,
    rebuild: v.optional(v.object({ collateralFactorBps: v.number(), through: v.number(), ...riskSums })),
    updatedAt: v.number(),
  }).index("by_market", ["chainId", "integrationId", "marketId"]),

  /** Every chart point, by scope. `source` separates a pool's pre-listing history from its live buckets. */
  series: defineTable({
    chainId: v.number(),
    scopeKind: v.string(),
    scopeKey: v.string(),
    resolution: v.union(v.literal("hour"), v.literal("day")),
    bucketStart: v.number(),
    source: v.union(v.literal("live"), v.literal("history")),
    blockNumber: dec,
    values: v.record(v.string(), dec),
    /**
     * True on made-up history of a testnet (seed/sepoliaHistory.ts): a `live` bucket at block 0, before the scope's first
     * real sample. Every reader treats it as history; an import of the same bucket replaces it with the real row.
     */
    seeded: v.optional(v.boolean()),
    /** On a made-up bucket written over a real one (the scope was still empty then): the real one, put back by `remove`. */
    real: v.optional(v.object({ blockNumber: dec, values: v.record(v.string(), dec) })),
  })
    .index("by_scope", ["scopeKind", "scopeKey", "resolution", "bucketStart"])
    .index("by_bucket", ["scopeKind", "scopeKey", "resolution", "bucketStart", "source"])
    .index("by_resolution_time", ["resolution", "bucketStart"]),

  /**
   * Editorial content of one page, loaded from the listing metadata file whose hash the governance operation commits
   * to. `scope` is the page kind: lend (Hub asset), asset (CDP debt reserve), pool (market), spoke, token or hub.
   */
  // The long listing text of a `marketContent` row, apart so the queries that read every content row (names, slugs,
  // visuals) do not read it too.
  marketContentText: defineTable({
    scope: v.union(v.literal("lend"), v.literal("asset"), v.literal("pool"), v.literal("spoke"), v.literal("token"), v.literal("hub")),
    chainId: v.number(),
    key: v.string(),
    longText: v.optional(v.string()),
    stats: v.array(v.object({ label: v.string(), value: v.string(), href: v.optional(v.string()) })),
    history: v.array(v.object({ date: v.string(), title: v.string(), description: v.optional(v.string()) })),
    faqs: v.array(v.object({ question: v.string(), answer: v.string() })),
  }).index("by_key", ["scope", "chainId", "key"]),
  // The icons of a `marketContent` row, apart so the content rows the list queries read stay small and the lists ship
  // them through `markets.listMarketVisuals`, a result that only changes with a new listing.
  marketVisuals: defineTable({
    scope: v.union(v.literal("lend"), v.literal("asset"), v.literal("pool"), v.literal("spoke"), v.literal("token"), v.literal("hub")),
    chainId: v.number(),
    key: v.string(),
    visuals: v.array(v.object({ symbol: v.string(), shortLabel: v.string(), bgClassName: v.string(), textClassName: v.string(), iconUrl: v.optional(v.string()) })),
  }).index("by_key", ["scope", "chainId", "key"]),
  marketContent: defineTable({
    scope: v.union(v.literal("lend"), v.literal("asset"), v.literal("pool"), v.literal("spoke"), v.literal("token"), v.literal("hub")),
    chainId: v.number(),
    /** The scope's on-chain key: `hub:assetId`, `spoke:reserveId`, `integrationId:marketId`, a Spoke, token or Hub address. */
    key: v.string(),
    slug: v.string(),
    name: v.string(),
    symbol: v.optional(v.string()),
    category: v.optional(v.union(v.literal("stable"), v.literal("crypto"), v.literal("stock"))),
    venueLabel: v.optional(v.string()),
    iconUrl: v.optional(v.string()),
    description: v.string(),
    longText: v.optional(v.string()),
    // Moved to `marketContentText` (read by the detail pages only); optional until every row is moved.
    stats: v.optional(v.array(v.object({ label: v.string(), value: v.string(), href: v.optional(v.string()) }))),
    history: v.optional(v.array(v.object({ date: v.string(), title: v.string(), description: v.optional(v.string()) }))),
    faqs: v.optional(v.array(v.object({ question: v.string(), answer: v.string() }))),
    // Moved to `marketVisuals`; read until every row is moved.
    visuals: v.optional(
      v.array(v.object({ symbol: v.string(), shortLabel: v.string(), bgClassName: v.string(), textClassName: v.string(), iconUrl: v.optional(v.string()) })),
    ),
    resources: v.optional(v.array(v.object({ label: v.string(), href: v.string() }))),
    links: v.optional(
      v.object({
        website: v.optional(v.string()),
        x: v.optional(v.string()),
        docs: v.optional(v.string()),
        github: v.optional(v.string()),
        audits: v.optional(v.array(v.object({ label: v.string(), href: v.string() }))),
      }),
    ),
    risk: v.optional(
      v.object({
        summary: v.string(),
        reviewedAt: v.optional(v.string()),
        factors: v.array(
          v.object({
            id: v.string(),
            label: v.string(),
            level: v.union(v.literal("low"), v.literal("moderate"), v.literal("elevated"), v.literal("high")),
            text: v.string(),
            bps: v.optional(v.number()),
          }),
        ),
        dependencies: v.optional(
          v.array(v.object({ kind: v.union(v.literal("amm"), v.literal("oracle"), v.literal("hub"), v.literal("spoke")), label: v.string(), address: v.string() })),
        ),
      }),
    ),
    /** A Hub page's risk disclosures for its Borrow and Lend pages. */
    disclosures: v.optional(v.object({ borrow: v.optional(v.string()), lend: v.optional(v.string()) })),
    contentHash: v.string(),
    operationId: v.string(),
    loadedAt: v.number(),
  })
    .index("by_key", ["scope", "chainId", "key"])
    .index("by_slug", ["scope", "slug"]),

  /** Timelock operations that may carry listing metadata: the salt is the keccak256 of the metadata file. */
  listingOperations: defineTable({
    chainId: v.number(),
    operationId: v.string(),
    salt: v.string(),
    status: v.union(v.literal("scheduled"), v.literal("executed"), v.literal("loaded"), v.literal("noMetadata"), v.literal("rejected")),
    executedBlock: v.optional(dec),
    error: v.optional(v.string()),
    updatedAt: v.number(),
  }).index("by_op", ["chainId", "operationId"]),

  /** Configuration changes shown in each page's changelog, derived from ingested events. */
  parameterChanges: defineTable({
    chainId: v.number(),
    scope: v.union(v.literal("lend"), v.literal("asset"), v.literal("pool"), v.literal("chain")),
    key: v.string(),
    parameter: v.string(),
    previous: v.string(),
    current: v.string(),
    at: v.number(),
    blockNumber: dec,
    txHash: v.string(),
    source: v.string(),
  })
    .index("by_scope", ["scope", "chainId", "key", "at"])
    .index("by_parameter", ["chainId", "scope", "key", "parameter", "at"])
    // A rewind removes the changes of each log it removes (ingest/apply.ts `rewind`), without reading the chain's others.
    .index("by_chain_tx", ["chainId", "txHash"]),

  /**
   * Accounts announced on chain (`AaveAdapter.AccountCreated`): wallet ↔ proxy, for wallet views and borrower lists.
   * The market is the announcing AaveAdapter's integration's.
   */
  accounts: defineTable({
    chainId: v.number(),
    spoke: address,
    proxy: address,
    wallet: address,
    integrationId: v.number(),
    marketId: dec,
    blockNumber: dec,
  })
    .index("by_key", ["chainId", "spoke", "proxy"])
    .index("by_proxy", ["chainId", "proxy"])
    .index("by_wallet", ["wallet"]),

  /**
   * LPVault logs of pledged positions (one NFT an LPVault holds), one row per log, for the Loop cashflow: the pledge
   * (account, market), the wallet (`AaveAdapter.Pledged`), fees collected, the release. Kept per log, not as running
   * sums, so a rewind deletes rows above the checkpoint like the other import tables.
   */
  positionEvents: defineTable({
    chainId: v.number(),
    lpVault: address,
    positionKey: hex,
    kind: v.union(v.literal("pledged"), v.literal("wallet"), v.literal("collected"), v.literal("released")),
    integrationId: v.optional(v.number()),
    marketId: v.optional(dec),
    account: v.optional(address),
    /** The position's wallet on every row once known: the `wallet` log's own, else the pledging account's (`accounts`). */
    wallet: v.optional(address),
    amount0: v.optional(dec),
    amount1: v.optional(dec),
    blockNumber: dec,
    logIndex: v.number(),
    txHash: v.string(),
    at: v.number(),
  })
    .index("by_position", ["chainId", "lpVault", "positionKey"])
    .index("by_market", ["chainId", "integrationId", "marketId"])
    .index("by_wallet", ["wallet", "at"])
    .index("by_chain_block", ["chainId", "blockNumber"]),

  /**
   * Where each pledged NFT is held now, folded from its `positionEvents` (lib/pledgeCounts.ts): the market of its latest
   * pledge, absent once released. `marketPledges` counts the rows per market.
   */
  nftPledges: defineTable({
    chainId: v.number(),
    lpVault: address,
    positionKey: hex,
    integrationId: v.optional(v.number()),
    marketId: v.optional(dec),
  }).index("by_position", ["chainId", "lpVault", "positionKey"]),

  /** Pledged NFTs a market holds now: its `nftPledges` rows, counted as they move (lib/pledgeCounts.ts). */
  marketPledges: defineTable({
    chainId: v.number(),
    integrationId: v.number(),
    marketId: dec,
    held: v.number(),
  }).index("by_market", ["chainId", "integrationId", "marketId"]),

  /**
   * A Spoke's logs of one announced account (PositionProxy), one row per log: borrowed (`Borrow.drawnAmount`), repaid
   * (`Repay.totalAmountRepaid`, `LiquidationCall.debtAmountRestored`), a reported deficit, the risk premium.
   */
  accountDebtEvents: defineTable({
    chainId: v.number(),
    spoke: address,
    proxy: address,
    kind: v.union(v.literal("borrow"), v.literal("repay"), v.literal("liquidation"), v.literal("deficit"), v.literal("premium")),
    reserveId: v.optional(dec),
    amount: v.optional(dec),
    riskPremiumBps: v.optional(v.number()),
    /** The account's wallet (`accounts`), set at import; absent on rows imported before it was stored. */
    wallet: v.optional(address),
    blockNumber: dec,
    logIndex: v.number(),
    txHash: v.string(),
    at: v.number(),
  })
    .index("by_account", ["chainId", "spoke", "proxy"])
    .index("by_wallet_at", ["wallet", "at"])
    .index("by_chain_block", ["chainId", "blockNumber"]),

  /**
   * Spoke share movements, one row per (log, user, side): supplied shares (`Supply`, `Withdraw`, a liquidation's
   * collateral shares) and drawn shares (`Borrow`, `Repay`, a liquidation's debt shares, `ReportDeficit` as a reset to
   * zero). Kept per log so `rewind` can delete what lies above a checkpoint and refold `shareBalances` (lib/holders.ts).
   */
  shareEvents: defineTable({
    chainId: v.number(),
    spoke: address,
    reserveId: dec,
    side: v.union(v.literal("supply"), v.literal("debt")),
    user: address,
    /** Signed share change. */
    delta: dec,
    /** True for a `ReportDeficit`: the user's drawn shares in the reserve go to zero. */
    reset: v.optional(v.boolean()),
    blockNumber: dec,
    logIndex: v.number(),
    txHash: v.string(),
    at: v.number(),
  })
    .index("by_holder", ["chainId", "spoke", "reserveId", "side", "user"])
    .index("by_log", ["chainId", "txHash", "logIndex"])
    .index("by_chain_block", ["chainId", "blockNumber"]),

  /**
   * Current shares per (Spoke, reserve, side, user), folded from `shareEvents`: the top-holder lists (holders.ts).
   * `holder` is the wallet behind an announced account proxy, else the user itself (a Lend Spoke supplier).
   */
  shareBalances: defineTable({
    chainId: v.number(),
    spoke: address,
    reserveId: dec,
    side: v.union(v.literal("supply"), v.literal("debt")),
    user: address,
    holder: address,
    shares: dec,
    /** Time of the latest log that moved these shares, ms. */
    lastActivityAt: v.number(),
    blockNumber: dec,
  })
    .index("by_reserve", ["chainId", "spoke", "reserveId", "side"])
    .index("by_reserve_holder", ["chainId", "spoke", "reserveId", "side", "holder"])
    .index("by_key", ["chainId", "spoke", "reserveId", "side", "user"])
    .index("by_holder", ["holder"])
    .index("by_user", ["chainId", "spoke", "side", "user"]),

  /**
   * Per (Spoke, reserve, side, holder): the positive shares of the holder's accounts there, summed from `shareBalances`
   * (lib/holders.ts `refreshHolder`), so a top-holder list reads the largest holders by `rank` and never all of them.
   */
  reserveHolders: defineTable({
    chainId: v.number(),
    spoke: address,
    reserveId: dec,
    side: v.union(v.literal("supply"), v.literal("debt")),
    holder: address,
    shares: dec,
    /** `shares` as 78 digits, so the index orders a reserve's holders by size. */
    rank: v.string(),
    /** The latest activity of the holder's accounts there, ms. */
    lastActivityAt: v.number(),
  })
    .index("by_key", ["chainId", "spoke", "reserveId", "side", "holder"])
    .index("by_rank", ["chainId", "spoke", "reserveId", "side", "rank"]),

  /** Per (Spoke, reserve, side): the sum of its `reserveHolders` shares and how many holders there are. */
  shareTotals: defineTable({
    chainId: v.number(),
    spoke: address,
    reserveId: dec,
    side: v.union(v.literal("supply"), v.literal("debt")),
    shares: dec,
    holders: v.number(),
  }).index("by_key", ["chainId", "spoke", "reserveId", "side"]),

  /**
   * The price source of each Lend and debt reserve: the Spoke's AaveOracle and its `getReserveSource`, with the
   * governance of the Spoke's price sources. Read by the sampler (oracle.ts).
   */
  oracleSources: defineTable({
    chainId: v.number(),
    spoke: address,
    reserveId: dec,
    aaveOracle: address,
    source: address,
    governedBy: v.union(v.null(), v.object({ spoke: address, accessManager: address, roleId: dec, holder: v.union(address, v.null()) })),
    ...read,
  }).index("by_key", ["chainId", "spoke", "reserveId"]),

  /**
   * The latest answer of each price source and LPOracle, read by the sampler (oracle.ts). A feed's `roundUpdatedAt` is
   * its latest round's time in seconds. An LPOracle row names the AaveOracle and reserves it reads each token's price
   * from (its reference Spoke's), and that Spoke's price-source governance.
   */
  oracleRounds: defineTable({
    chainId: v.number(),
    address,
    kind: v.union(v.literal("feed"), v.literal("lp")),
    answer: v.union(dec, v.null()),
    decimals: v.number(),
    roundUpdatedAt: v.union(v.number(), v.null()),
    description: v.union(v.string(), v.null()),
    /** "Chainlink" for an `EACAggregatorProxy` (it answers `aggregator()`), "Fixed price" for a fixed source; null otherwise. */
    provider: v.union(v.string(), v.null()),
    aaveOracle: v.optional(address),
    legs: v.optional(v.array(v.object({ token: address, reserveId: dec, source: address }))),
    governedBy: v.optional(v.union(v.null(), v.object({ spoke: address, accessManager: address, roleId: dec, holder: v.union(address, v.null()) }))),
    ...read,
  }).index("by_key", ["chainId", "address"]),

  /**
   * Token balances of each concentrated-liquidity pool a market lists on Uniswap v3 or Aerodrome Slipstream: the
   * pool contract's own `balanceOf` of its two tokens, read by the sampler (poolBalances.ts). A Uniswap
   * v4 pool shares the PoolManager's balance, so its amounts come from the indexer's pool series (`tvl0`, `tvl1`).
   */
  poolBalances: defineTable({
    chainId: v.number(),
    pool: address,
    balance0: dec,
    balance1: dec,
    ...read,
  }).index("by_pool", ["chainId", "pool"]),

  /** Each loop and unwind execution of an NFT, with the totals its event carries (lib/loop.ts `LoopExecution`). */
  loopExecutions: defineTable({
    chainId: v.number(),
    positionKey: hex,
    integrationId: v.optional(v.number()),
    marketId: v.optional(dec),
    kind: v.union(v.literal("loop"), v.literal("deleverage"), v.literal("close")),
    /** The wallet the executor ran for (the event's `wallet`); absent on rows imported before it was stored (`migrations/perWallet`). */
    wallet: v.optional(address),
    /** The debt reserve on the market's Spoke the execution borrowed or repaid (the event's `reserveId`); absent on rows imported before it was stored. */
    reserveId: v.optional(dec),
    liquidityDelta: dec,
    borrowed: dec,
    repaid: dec,
    swappedIn: dec,
    swappedOut: dec,
    refundedDebtToken: dec,
    refundedOtherToken: dec,
    finalDebt: dec,
    healthFactorWad: v.union(dec, v.null()),
    /** An unwind's Aave V3 flash-loan premium in the debt token: a one-time cost. */
    flashPremium: v.optional(dec),
    blockNumber: dec,
    logIndex: v.number(),
    txHash: v.string(),
    at: v.number(),
  })
    .index("by_position", ["chainId", "positionKey", "at"])
    .index("by_market", ["chainId", "integrationId", "marketId", "at"])
    .index("by_wallet_at", ["wallet", "at"])
    .index("by_chain_block", ["chainId", "blockNumber"]),

  /**
   * Hooked Uniswap v4 pools registered with an approved hook, and the hook's fee mode for each, one row per log (the
   * latest per pool applies). Every Loop pool has a dynamic fee priced by Uniswap Labs' StablePair (`stable`) or
   * VolatilePair (`volatile`) fee, configured before registration; `feeConfig` is that configuration as emitted.
   */
  loopPools: defineTable({
    chainId: v.number(),
    poolId: hex,
    hook: address,
    /** The Uniswap v4 LPVault the pool is registered on (its approved-hook list applies); absent before registration. */
    lpVault: v.optional(address),
    /** Null until the hook sets the pool's mode (`StableFeeConfigSet` or `VolatileFeeConfigSet`). */
    feeType: v.union(v.literal("stable"), v.literal("volatile"), v.null()),
    feeConfig: v.union(v.record(v.string(), dec), v.null()),
    blockNumber: dec,
    logIndex: v.number(),
  })
    .index("by_pool", ["chainId", "poolId", "blockNumber"])
    .index("by_chain_block", ["chainId", "blockNumber"]),

  /** Each Uniswap v4 LPVault's hook approvals (`HookApprovalSet`), one row per log; the latest per hook applies. */
  loopHookApprovals: defineTable({
    chainId: v.number(),
    lpVault: address,
    hook: address,
    approved: v.boolean(),
    blockNumber: dec,
    logIndex: v.number(),
  })
    .index("by_hook", ["chainId", "lpVault", "hook"])
    .index("by_chain_block", ["chainId", "blockNumber"]),

  /** Export import state, one row per chain (README, "Scheduled pull"). */
  ingestCheckpoints: defineTable({
    chainId: v.number(),
    throughBlock: dec,
    throughBlockHash: v.string(),
    schemaVersion: v.number(),
    lastPageHash: v.string(),
    seriesThroughTime: v.number(),
    /**
     * The series schema version the stored series rows were imported under. When it differs from
     * `SERIES_SCHEMA_VERSION` (absent counts as differing), the pull resets `seriesThroughTime` to -1 and re-imports every
     * closed bucket, replacing the stored live rows (ingest/apply.ts `resetSeriesCursor`).
     */
    seriesSchemaVersion: v.optional(v.number()),
    updatedAt: v.number(),
  }).index("by_chain", ["chainId"]),

  /**
   * Progress of the made-up history of a testnet (seed/sepoliaHistory.ts). Per chain one row, `key` "chain": "running"
   * until every charted scope is marked, then "done" (a later run changes nothing), with the run's clock and the cutoff
   * of scopes without a stored real sample (seconds). Per scope one row, `key` `scopeKind:scopeKey`, once its buckets
   * are written ("seeded", `until` bounding their starts) or found not needed ("skipped").
   */
  seededHistory: defineTable({
    chainId: v.number(),
    key: v.string(),
    status: v.union(v.literal("running"), v.literal("done"), v.literal("seeded"), v.literal("skipped")),
    cutoff: v.optional(v.number()),
    now: v.optional(v.number()),
    rows: v.number(),
    until: v.optional(v.number()),
    updatedAt: v.number(),
  }).index("by_key", ["chainId", "key"]),

  ingestCheckpointHistory: defineTable({
    chainId: v.number(),
    throughBlock: dec,
    throughBlockHash: v.string(),
  }).index("by_chain_block", ["chainId", "throughBlock"]),

  /**
   * Recent decoded logs (30 days) with the scope keys the activity feeds filter by. `key` is `chainId:txHash:logIndex`,
   * the duplicate check of the import.
   */
  ingestedLogs: defineTable({
    key: v.string(),
    chainId: v.number(),
    kind: v.string(),
    blockNumber: dec,
    blockHash: v.string(),
    txHash: v.string(),
    logIndex: v.number(),
    address,
    at: v.number(),
    args: v.any(),
    hubAssetKey: v.optional(v.string()),
    spokeReserveKey: v.optional(v.string()),
    marketKey: v.optional(v.string()),
    wallet: v.optional(address),
    /** A wallet's Lend supply: the USD it added to `rewardTotals.supplyUsd` when stored, so a rewind takes back exactly that. */
    supplyUsd: v.optional(v.number()),
  })
    .index("by_key", ["key"])
    .index("by_hub_asset", ["hubAssetKey", "at"])
    .index("by_spoke_reserve", ["spokeReserveKey", "at"])
    .index("by_market", ["marketKey", "at"])
    .index("by_wallet", ["wallet", "at"])
    .index("by_contract_event", ["chainId", "address", "kind"])
    // One reserve's config events (a pool page's band freezes and risk configs) without reading the Spoke's others.
    .index("by_contract_event_reserve", ["chainId", "address", "kind", "args.reserveId"])
    .index("by_wallet_tx", ["wallet", "chainId", "txHash"])
    // A rewind finds the wallet's earliest other log of a quest kind (lib/rewindDerived.ts).
    .index("by_wallet_kind", ["wallet", "kind", "at"])
    .index("by_at", ["at"])
    // A rewind reads one chain's newest logs (ingest/apply.ts `rewind`), never another chain's.
    .index("by_chain_at", ["chainId", "at"]),

  /** Progress of each pool's pre-listing history import; ranges apply in order, each once. */
  /**
   * A wallet's activity feed, one row per action as the dashboard shows it (wallet/activity.ts): written when the import
   * stores the log (lib/walletActivity.ts), with the USD value at that time, so reading the feed is one indexed read.
   * `key` is the log key, or for a loop transaction its LoopExecutor log's key. Kept as long as `ingestedLogs` (30 days).
   */
  walletActivity: defineTable({
    wallet: address,
    chainId: v.number(),
    key: v.string(),
    txHash: hex,
    at: v.number(),
    kind: v.string(),
    amountLabel: v.string(),
    amountUsd: v.optional(v.number()),
    tokenAmountLabel: v.optional(v.string()),
    token0AmountLabel: v.optional(v.string()),
    token1AmountLabel: v.optional(v.string()),
    tokenSymbol: v.optional(v.string()),
    tokenSymbolSecondary: v.optional(v.string()),
    walletLabel: v.string(),
    counterpartyLabel: v.optional(v.string()),
    txHashShort: v.string(),
    href: v.optional(v.string()),
    page: v.optional(v.object({ scope: v.union(v.literal("lend"), v.literal("asset"), v.literal("pool")), slug: v.string() })),
  })
    .index("by_wallet_at", ["wallet", "at"])
    .index("by_key", ["key"])
    .index("by_at", ["at"]),

  poolBackfills: defineTable({
    chainId: v.number(),
    pool: address,
    fromBlock: dec,
    throughBlock: dec,
    listedBlock: dec,
    updatedAt: v.number(),
  }).index("by_pool", ["chainId", "pool"]),

  /** Frontend fee rules (one row, `key` "default"); every rate within 0..MAX_FEE_BPS (25). No recipient: the app reads `feeRecipient` on chain. */
  feeConfig: defineTable({
    key: v.string(),
    enabled: v.boolean(),
    defaultBps: v.number(),
    actionBps: v.record(v.string(), v.number()),
    exemptActions: v.array(v.string()),
    maxFeeUsd: v.union(v.null(), v.number()),
    /** Points redemption rules (lib/redemption.ts); the defaults apply while absent. */
    redemption: v.optional(v.object({ pointsPerStep: v.number(), bpsPerStep: v.number(), days: v.number(), maxBps: v.number() })),
    updatedAt: v.number(),
  }).index("by_key", ["key"]),

  /** Gas price and native token price per chain, refreshed by a cron for the total shown before signing. */
  chainGas: defineTable({
    chainId: v.number(),
    baseFeeWei: dec,
    priorityFeeWei: dec,
    nativeUsd8: dec,
    blockNumber: dec,
    /** That block's time, seconds. */
    blockTime: v.optional(v.number()),
    /** The time of the chain's last completed sample: every price of the chain was found true then. */
    updatedAt: v.number(),
  }).index("by_chain", ["chainId"]),

  /** Where the sampler (ingest/sampler.ts) stands on a chain: what it must watch for a change since its last block. */
  chainSamples: defineTable({
    chainId: v.number(),
    blockNumber: dec,
    /** The contracts whose logs can change a remembered view. */
    watched: v.array(address),
    /** Logs already acted on in the last blocks, which the next run reads again (`blockHash:logIndex`). */
    seen: v.array(v.string()),
    nativeUsd8: dec,
    /** The last read of every view, and the last read of what changes without a log, ms. */
    fullAt: v.number(),
    slowAt: v.number(),
    /** The last read of the prices and totals whatever the logs said, ms (absent on a sample from before it). */
    liveAt: v.optional(v.number()),
    updatedAt: v.number(),
  }).index("by_chain", ["chainId"]),

  /** The sampler's remembered views as packed text (`packAnswers`), the prices and totals apart from the settings. */
  sampleAnswers: defineTable({ chainId: v.number(), live: v.boolean(), part: v.number(), body: v.string() }).index("by_part", ["chainId", "live", "part"]),

  /** The published edge copies (edgeSnapshot.ts): each file's content and time, and the settings its index carries. */
  edgeCopies: defineTable({
    key: v.literal("edge"),
    files: v.array(v.object({ path: v.string(), hash: v.string(), at: v.number() })),
    config: v.any(),
    checkedAt: v.number(),
  }).index("by_key", ["key"]),

  // ---- App features (moved from the web app's former backend): token prices for tokens outside the protocol,
  // FX, support requests, wallet preferences, the SIWE route rate limiter and Ask AI. ----

  /**
   * Real token spot prices — the ONE place the app reads live market data
   * (`convex/prices.ts refreshPrices`, from DefiLlama). Supply/borrow/TVL stay
   * simulated. One row per lowercase base symbol.
   */
  tokenPrices: defineTable({
    /** Lowercase base symbol, e.g. "usdc". Matches SpokeBorrowableRecord.baseAssetId. */
    symbol: v.string(),
    /** DefiLlama coin id (chain:address or coingecko:id). */
    llamaId: v.string(),
    /**
     * Prefer (chainId, contractAddress) over symbol for identity — two tokens on
     * different chains can share a symbol. Absent for coingecko-id quotes (e.g. native
     * ETH), which carry no contract.
     */
    chainId: v.optional(v.number()),
    contractAddress: v.optional(v.string()),
    priceUsd: v.number(),
    decimals: v.optional(v.number()),
    /** DefiLlama price confidence (0..1). */
    confidence: v.optional(v.number()),
    /**
     * Freshness lineage: sourceUpdatedAt = provider's own quote time, fetchedAt = when the
     * response arrived, snapshotAt = when the row was written. A failed refresh writes
     * nothing, so none of these ever advance on stale data. `status` is the classification
     * at write time; the client re-derives live age as well.
     */
    sourceUpdatedAt: v.optional(v.number()),
    fetchedAt: v.optional(v.number()),
    snapshotAt: v.optional(v.number()),
    status: v.optional(v.union(v.literal("fresh"), v.literal("stale"), v.literal("invalid"))),
    /**
     * "defillama" = hourly live spot; "baseline" = seeded snapshot used until the first
     * live refresh. A live upsert always overwrites a baseline on the same symbol.
     */
    source: v.string(),
    /**
     * 24h price change as a 1e18 wad (bigint stored as a string). Absent when DefiLlama
     * omits percentChange1d, and the UI then suppresses the delta arrow.
     */
    priceChange24hWad: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index("by_symbol", ["symbol"])
    .index("by_chain_contract", ["chainId", "contractAddress"]),

  /**
   * Last successful oracle/FX provider check. Written on every successful refresh even
   * when the quotes are unchanged, so freshness is observable without rewriting quote
   * rows — which would invalidate every price subscriber.
   */
  oracleProviderHealth: defineTable({
    kind: v.union(v.literal("prices"), v.literal("fx")),
    checkedAt: v.number(),
    sourceUpdatedAt: v.optional(v.number()),
    quoteCount: v.number(),
    written: v.number(),
    unchanged: v.number(),
  }).index("by_kind", ["kind"]),

  /**
   * Daily closing token prices, one row per (symbol, UTC day). Deliberately SEPARATE from
   * `tokenPrices`: the UI reads `tokenPrices`, charts read this, so an old value can never
   * be mistaken for the live price.
   */
  tokenPricesHistory: defineTable({
    symbol: v.string(),
    day: v.string(),
    priceUsd: v.number(),
    updatedAt: v.number(),
  }).index("by_symbol_day", ["symbol", "day"]),

  /**
   * Fiat FX rates, refreshed server-side from open.er-api.com so conversion never depends
   * on client polling. `usdPerUnit` = units of the currency per 1 USD (USD row is always 1).
   * Same freshness lineage as tokenPrices; a failed refresh writes nothing.
   */
  fxRates: defineTable({
    currency: v.string(),
    usdPerUnit: v.number(),
    source: v.string(),
    status: v.optional(v.union(v.literal("fresh"), v.literal("stale"), v.literal("invalid"))),
    sourceUpdatedAt: v.optional(v.number()),
    fetchedAt: v.optional(v.number()),
    updatedAt: v.number(),
  }).index("by_currency", ["currency"]),

  /**
   * Support Center submissions. Wallet/email are optional because the sender may not be
   * signed in; status starts at "new".
   */
  supportRequests: defineTable({
    wallet: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    category: v.string(),
    categoryLabel: v.optional(v.string()),
    topic: v.string(),
    topicLabel: v.optional(v.string()),
    message: v.string(),
    status: v.union(v.literal("new"), v.literal("in_progress"), v.literal("resolved")),
    userAgent: v.optional(v.string()),
    /** Salted hash of a wallet-less visitor's IP, for their hourly cap (support.ts); never the IP. */
    visitorHash: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_wallet", ["wallet"])
    .index("by_wallet_created", ["wallet", "createdAt"])
    .index("by_status", ["status"])
    .index("by_created_at", ["createdAt"]),

  /** The /onboarding step of each wallet (onboarding.ts); the funds themselves come from the local faucet. */
  onboardingProfiles: defineTable({
    wallet: v.string(),
    createdAt: v.number(),
    seedVersion: v.number(),
    onboardingStep: v.string(),
    onboardedAt: v.optional(v.number()),
    eligibilityTier: v.optional(v.number()),
    tierSeed: v.optional(v.string()),
    allocatedUsd: v.optional(v.number()),
    basketSnapshot: v.optional(v.array(v.object({ tokenId: v.string(), amount: v.number(), priceUsdAtClaim: v.number() }))),
    xHandle: v.optional(v.string()),
    tweetUrl: v.optional(v.string()),
    tweetedAt: v.optional(v.number()),
    claimTxSynthetic: v.optional(v.string()),
    /** The networks the wallet finished onboarding on; absent on a legacy "done", which counts for Sandbox only. */
    doneNetworks: v.optional(v.array(v.string())),
  }).index("by_wallet", ["wallet"]),

  /** The onboarding seats taken and the USD granted (one row). */
  onboardingEconomy: defineTable({
    userCount: v.number(),
    totalGrantedUsd: v.number(),
    status: v.union(v.literal("open"), v.literal("closed")),
  }),

  /** Permanent wallet identity and display preferences, independent of sign-in. */
  walletProfiles: defineTable({
    /** Lowercased, derived from the authenticated identity. */
    wallet: v.string(),
    /** The SIWE-JWT subject that saved the profile: the same lower-cased wallet. */
    authSubject: v.optional(v.string()),
    preferences: v.optional(
      v.object({
        theme: v.optional(v.string()),
        language: v.optional(v.string()),
        currency: v.optional(v.string()),
        showDollarAmounts: v.optional(v.boolean()),
        name: v.optional(v.string()),
        dexSources: v.optional(v.array(v.string())),
        ...storedPreferenceFields,
      }),
    ),
    /** The newest client time a preferences save carried (the max ever seen), so a client can ignore a stale echo. */
    preferencesUpdatedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_wallet", ["wallet"])
    .index("by_authSubject", ["authSubject"]),

  /**
   * When a wallet first interacted with Avana ("Member since"): the earliest of its first on-chain Avana event (the
   * import), its first submitted app transaction (`intents`) and its profile creation. Written only by the server
   * (lib/membership.ts keeps the minimum), never by a client.
   */
  memberships: defineTable({
    wallet: address,
    firstSeenAt: v.number(),
    source: v.union(v.literal("onchain"), v.literal("intent"), v.literal("profile")),
    updatedAt: v.number(),
  }).index("by_wallet", ["wallet"]),

  /**
   * Reward points ledger: one row per award, unique by (wallet, key) so replaying a log or an intent never awards twice.
   * `quest` rows come from the wallet's first on-chain deposit, borrow, repay or pledge; `fee` rows from verified fee
   * payments. Tenure points are not stored: they are computed from the membership at read time (lib/rewards.ts).
   */
  rewardEvents: defineTable({
    wallet: address,
    kind: v.union(v.literal("quest"), v.literal("fee")),
    key: v.string(),
    points: v.number(),
    at: v.number(),
  })
    .index("by_wallet_key", ["wallet", "key"])
    .index("by_wallet_at", ["wallet", "at"]),

  /** Markets a wallet pinned to its watchlist (`wallet/pinnedMarkets.ts`); one row per wallet and market page. */
  pinnedMarkets: defineTable({
    wallet: address,
    scope: v.union(v.literal("lend"), v.literal("pool")),
    slug: v.string(),
    pinnedAt: v.number(),
  }).index("by_wallet_slug", ["wallet", "slug"]),

  /**
   * A wallet's Portfolio figures once a day (`wallet/snapshots.ts`): net value, supplied, borrowed (USD) and the lowest
   * health factor (null without debt), as the app showed the signed-in wallet; one row per wallet and UTC day, the
   * day's last write kept. Portfolio 2's chart draws them.
   */
  walletSnapshots: defineTable({
    wallet: address,
    /** When the point was recorded, ms (older rows: the start of their UTC day). */
    day: v.number(),
    netValueUsd: v.number(),
    suppliedUsd: v.number(),
    borrowedUsd: v.number(),
    lowestHealthFactor: v.union(v.number(), v.null()),
    /** The LPs pledged on Borrow and the Umbrella stake (USD), for the hero's summary at a hovered time; older rows lack them. */
    pledgedUsd: v.optional(v.number()),
    stakedUsd: v.optional(v.number()),
    recordedAt: v.number(),
  }).index("by_wallet_day", ["wallet", "day"]),

  /** A wallet's older history read once per chain for the rewards (`wallet/backfill.ts`); `truncated` when it was longer than the pages read. */
  historyBackfills: defineTable({
    wallet: address,
    chainId: v.number(),
    doneAt: v.number(),
    truncated: v.boolean(),
  }).index("by_wallet", ["wallet"]),

  /** A wallet's invite code (`lib/referrals.ts`): one per wallet, unique across wallets. */
  referralCodes: defineTable({
    wallet: address,
    code: v.string(),
  })
    .index("by_wallet", ["wallet"])
    .index("by_code", ["code"]),

  /** A wallet that arrived with someone's code: attributed once; `activatedAt` is its first action (a quest-kind log or intent). */
  referralAttributions: defineTable({
    referred: address,
    owner: address,
    code: v.string(),
    capturedAt: v.number(),
    activatedAt: v.optional(v.number()),
  })
    .index("by_referred", ["referred"])
    .index("by_owner", ["owner"]),

  /** Points a wallet spent on a temporary fee discount (`lib/redemption.ts`): `bps` off every fee from `startsAt` to `endsAt`. */
  rewardRedemptions: defineTable({
    wallet: address,
    points: v.number(),
    bps: v.number(),
    startsAt: v.number(),
    endsAt: v.number(),
  })
    .index("by_wallet_ends", ["wallet", "endsAt"])
    .index("by_wallet_starts", ["wallet", "startsAt"]),

  /** Running sums of a wallet's `rewardEvents`, so a read never scans the ledger; `questIds` are the completed quests. */
  rewardTotals: defineTable({
    wallet: address,
    questPoints: v.number(),
    feePoints: v.number(),
    /** Lend supply so far in USD (each supply valued at the asset's price when it was recorded); drives the volume quest. */
    supplyUsd: v.optional(v.number()),
    /** Points spent on redemptions so far. */
    redeemedPoints: v.optional(v.number()),
    questIds: v.array(v.string()),
    /** Quest and fee points together, kept with every award: the leaderboard's order (absent on rows from before it). */
    points: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index("by_wallet", ["wallet"])
    .index("by_points", ["points"]),

  /** Per invite-code owner, the wallets it invited and how many of them are active (lib/referrals.ts): the leaderboard. */
  referralTotals: defineTable({
    owner: address,
    invited: v.number(),
    active: v.number(),
    updatedAt: v.number(),
  })
    .index("by_owner", ["owner"])
    .index("by_active", ["active", "invited"]),

  /**
   * A wallet's notifications (lib/notifications.ts): plain text the app shows as data. `dedupeKey` makes each write
   * idempotent per wallet; `readAt` is set when the wallet marks them read.
   */
  /** Ask AI check-ins: a wallet's read-only watches (price, health factor, rate), run by a cron; they alert, never trade. */
  askAICheckins: defineTable({
    wallet: address,
    kind: v.union(v.literal("price"), v.literal("health"), v.literal("rate")),
    /** Lowercase token symbol for price and rate watches. */
    symbol: v.optional(v.string()),
    /** The one loop or loan a health watch follows, by its market id; without it, the lowest of all positions. */
    position: v.optional(v.object({ product: v.union(v.literal("loop"), v.literal("borrow")), marketId: v.string(), label: v.string() })),
    direction: v.union(v.literal("above"), v.literal("below")),
    threshold: v.number(),
    paused: v.boolean(),
    createdAt: v.number(),
    lastFiredAt: v.optional(v.number()),
    /** The chat that set it: its notification's "Open chat" opens that chat. */
    threadId: v.optional(v.string()),
  })
    .index("by_wallet", ["wallet"])
    .index("by_paused", ["paused"]),

  notifications: defineTable({
    wallet: address,
    category: v.union(v.literal("earn"), v.literal("borrow"), v.literal("loop"), v.literal("rewards"), v.literal("positions")),
    kind: v.string(),
    title: v.string(),
    body: v.string(),
    href: v.optional(v.string()),
    dedupeKey: v.string(),
    createdAt: v.number(),
    readAt: v.optional(v.number()),
  })
    .index("by_wallet_created", ["wallet", "createdAt"])
    .index("by_wallet_dedupe", ["wallet", "dedupeKey"])
    .index("by_created", ["createdAt"])
    .index("by_wallet_read", ["wallet", "readAt"]),

  /** Web Push subscriptions of a wallet's browsers (wallet/push.ts): the endpoint and its RFC 8291 keys. */
  pushSubscriptions: defineTable({
    wallet: address,
    endpoint: v.string(),
    p256dh: v.string(),
    auth: v.string(),
    createdAt: v.number(),
  })
    .index("by_wallet", ["wallet"])
    .index("by_endpoint", ["endpoint"]),

  /**
   * Health alert state of an account the keeper reported below a health factor of 2 (alerts.ts). `healthNotified` and
   * `riskNotified` are set once the alert was sent and cleared once the account recovered 0.1 above the threshold; a row
   * with neither set is removed.
   */
  healthWatch: defineTable({
    chainId: v.number(),
    spoke: address,
    proxy: address,
    wallet: address,
    healthFactor: v.number(),
    healthNotified: v.boolean(),
    riskNotified: v.boolean(),
    block: dec,
    updatedAt: v.number(),
  })
    .index("by_account", ["chainId", "spoke", "proxy"])
    .index("by_wallet", ["wallet"])
    .index("by_chain", ["chainId"]),

  /** The rate of each Hub asset side at its last rate-change notification (alerts.ts); `key` is `chainId:hub:assetId:side`. */
  rateWatch: defineTable({
    key: v.string(),
    ratePct: v.number(),
    notifiedAt: v.number(),
    updatedAt: v.number(),
  }).index("by_key", ["key"]),

  /** Whether a wallet was told its points reach a redemption step; cleared once its points fall below one (alerts.ts). */
  rewardAlerts: defineTable({
    wallet: address,
    notified: v.boolean(),
    updatedAt: v.number(),
  }).index("by_wallet", ["wallet"]),

  /**
   * Shared per-key rate-limit buckets for the Next API route guards (SIWE nonce/verify/
   * dev-token). Must live here, not in process memory, so a horizontally-scaled deploy
   * enforces ONE limit across instances. `resetAt` = epoch ms the window ends.
   */
  /** Merkl incentives matched to one page at the chain's last successful fetch (incentives.ts). */
  incentives: defineTable({
    chainId: v.number(),
    scope: v.union(v.literal("lend"), v.literal("asset"), v.literal("pool")),
    slug: v.string(),
    aprPct: v.number(),
    rewardTokens: v.array(v.string()),
    opportunities: v.number(),
    updatedAt: v.number(),
  }).index("by_page", ["chainId", "scope", "slug"]),

  /** The last Merkl fetch per chain: `lastOkAt` null until one succeeds. */
  incentiveRuns: defineTable({
    chainId: v.number(),
    lastRunAt: v.number(),
    lastOkAt: v.union(v.number(), v.null()),
    error: v.optional(v.string()),
  }).index("by_chain", ["chainId"]),

  /** Hourly market risk scores (riskScores.ts); the model version names the formula that produced them. */
  riskScores: defineTable({
    chainId: v.number(),
    integrationId: v.number(),
    marketId: v.string(),
    model: v.string(),
    score: v.number(),
    level: v.union(v.literal("low"), v.literal("moderate"), v.literal("elevated"), v.literal("high")),
    factors: v.array(v.object({ id: v.string(), label: v.string(), points: v.number(), value: v.string() })),
    computedAt: v.number(),
  }).index("by_market", ["chainId", "integrationId", "marketId"]),

  /**
   * One day of a market's liquidations or a Hub asset's revenue (rollups.ts), kept past the 30-day log window.
   * `day` is the UTC day `YYYY-MM-DD`; `values` are USD amounts and counts.
   */
  dailyRollups: defineTable({
    chainId: v.number(),
    scopeKind: v.union(v.literal("market"), v.literal("hubAsset")),
    scopeKey: v.string(),
    day: v.string(),
    values: v.record(v.string(), v.number()),
    updatedAt: v.number(),
  }).index("by_scope", ["scopeKind", "scopeKey", "day"]),

  /**
   * Transaction progress of a submitted wallet transaction (lib/intents.ts): the hash, the wallet that signed it and a
   * label, never a target, amount or calldata (REQ-ARCH-140).
   */
  intents: defineTable({
    wallet: address,
    chainId: v.number(),
    txHash: hex,
    kind: v.string(),
    page: v.optional(v.object({ scope: v.union(v.literal("lend"), v.literal("asset"), v.literal("pool")), slug: v.string() })),
    status: v.union(v.literal("pending"), v.literal("included"), v.literal("failed"), v.literal("indexed"), v.literal("confirmed"), v.literal("dropped")),
    submittedAt: v.number(),
    blockNumber: v.optional(dec),
    blockHash: v.optional(hex),
    finalizedAt: v.optional(v.number()),
    /** Recent status observations, visible only to the wallet that recorded the intent. */
    observations: v.optional(v.array(v.object({
      status: v.string(),
      at: v.number(),
      blockNumber: v.optional(dec),
      finalizedAt: v.optional(v.number()),
    }))),
    /** False once the state is final; the tracker reads open intents, least recently checked first. */
    open: v.boolean(),
    checkedAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_wallet_tx", ["wallet", "chainId", "txHash"])
    .index("by_wallet", ["wallet", "submittedAt"])
    // A rewind asks whether an on-chain intent of a kind still earns a quest (lib/rewindDerived.ts).
    .index("by_wallet_kind_status", ["wallet", "kind", "status"])
    .index("by_open", ["chainId", "open", "checkedAt"])
    // A tracker run reads its batch wallet by wallet, so one wallet's backlog never fills it (intents.ts `open`).
    .index("by_open_wallet", ["chainId", "open", "wallet", "checkedAt"]),

  /**
   * Per chain, the intent tracker run that is scheduled while the chain has open intents (intents.ts): `run` is the
   * time it was scheduled and the token that run carries, so only the latest run schedules the next. No row: no
   * tracker is scheduled.
   */
  intentTrackers: defineTable({
    chainId: v.number(),
    run: v.number(),
    recovery: v.optional(v.id("_scheduled_functions")),
    /** The last wallet the finished run's batch reached: the next run goes on from the one after it. */
    afterWallet: v.optional(address),
  }).index("by_chain", ["chainId"]),

  /**
   * SIWE sign-in sessions the web app's server opens and revokes (siweSessions.ts). `sessionId` is the SHA-256 of the
   * session's JWT ID, never the token; a revoked or expired session no longer authorizes per-wallet features.
   */
  siweSessions: defineTable({
    sessionId: v.string(),
    wallet: address,
    issuedAt: v.number(),
    expiresAt: v.number(),
    revokedAt: v.optional(v.number()),
  })
    .index("by_session", ["sessionId"])
    .index("by_wallet", ["wallet", "issuedAt"])
    .index("by_expiry", ["expiresAt"]),

  /** Single-use SIWE nonces. The cookie is not the record: `consumeNonce` deletes the row. */
  siweNonces: defineTable({
    nonce: v.string(),
    expiresAt: v.number(),
  })
    .index("by_nonce", ["nonce"])
    .index("by_expiry", ["expiresAt"]),

  rateLimitBuckets: defineTable({
    key: v.string(),
    count: v.number(),
    resetAt: v.number(),
  }).index("by_key", ["key"]),

  /**
   * The faucet's grants (faucetGrants.ts), one row per (chain, wallet): "pending" while the web app's server runs the
   * grant (it holds the chain's lock until `lockedUntil`), then "done" with the recorded steps, or "failed" (the next
   * claim retries it). "queued": its jobs wait in or run from the queue (faucetQueue.ts).
   */
  faucetGrants: defineTable({
    chainId: v.number(),
    /** The chain's name in the app ("ethereum", "base"), as the grant record shows it. */
    chain: v.string(),
    /** Lower case. */
    wallet: address,
    status: v.union(v.literal("queued"), v.literal("pending"), v.literal("done"), v.literal("failed")),
    /** The claim that holds the row; only it may finish the grant. */
    claimId: v.string(),
    claimedAt: v.number(),
    /** A pending claim older than this is stale: its run ended without finishing, and the next claim takes over. */
    lockedUntil: v.number(),
    grantedAt: v.optional(v.number()),
    steps: v.optional(
      v.array(v.object({ step: v.string(), detail: v.string(), txHash: v.optional(hex), failed: v.optional(v.boolean()) })),
    ),
    error: v.optional(v.string()),
    failedStep: v.optional(v.string()),
    /** Kept on rows from when ETH was refilled; no longer written. */
    gasRefilledAt: v.optional(v.number()),
    /** Salted hash of the network the wallet's first grant was asked from (faucetGrants.claim); never the IP. */
    networkHash: v.optional(v.string()),
  })
    .index("by_wallet", ["wallet", "chainId"])
    .index("by_network", ["networkHash"])
    .index("by_chain_status", ["chainId", "status"]),

  /**
   * The faucet's queue (faucetQueue.ts): what a wallet still gets, one row per job. `lines` names its grant lines; none
   * on a wallet's first share. A job with a `leaseId` is with that worker, one without waits.
   */
  faucetJobs: defineTable({
    chainId: v.number(),
    wallet: address,
    lane: v.number(),
    /** 0: a first share (ETH, tokens, the first LPs), served before every 1, the rest. */
    stage: v.number(),
    lines: v.optional(v.array(v.string())),
    leaseId: v.optional(v.string()),
    attempts: v.number(),
  })
    .index("by_wallet", ["chainId", "wallet"])
    .index("by_lane", ["chainId", "lane", "leaseId", "stage"]),

  /**
   * The faucet's sending wallets, one row per lane: the worker that has it, and the transactions of its one nonce in
   * flight (a second one is the first sent again at a higher fee) with what each gives.
   */
  faucetLanes: defineTable({
    chainId: v.number(),
    lane: v.number(),
    leaseId: v.optional(v.string()),
    leasedUntil: v.number(),
    txs: v.array(
      v.object({
        hash: v.string(),
        nonce: v.number(),
        jobs: v.array(
          v.object({
            id: v.id("faucetJobs"),
            steps: v.array(v.object({ step: v.string(), detail: v.string(), failed: v.optional(v.boolean()), kept: v.optional(v.boolean()) })),
            next: v.optional(v.array(v.string())),
          }),
        ),
      }),
    ),
    /** Lane 0: wallets given their ETH, and the levels the team was last emailed at. */
    funded: v.optional(v.number()),
    told: v.optional(v.object({ eth: v.optional(v.number()), token: v.optional(v.number()), funded: v.optional(v.number()) })),
  }).index("by_lane", ["chainId", "lane"]),

  /**
   * Block timestamps read from Convex's RPC for older activity (`wallet/history:older`), by chain and block number.
   * A row is used only while its hash matches the record's block hash.
   */
  blockTimestamps: defineTable({
    chainId: v.number(),
    blockNumber: dec,
    blockHash: v.string(),
    timestampMs: v.number(),
  }).index("by_block", ["chainId", "blockNumber"]),

  /** Owner mapping and lifecycle metadata for Convex Agent Ask AI threads. */
  askAIThreads: defineTable({
    threadId: v.string(),
    ownerSubject: v.string(),
    title: v.string(),
    /** "deleted": hidden from its owner but kept, like every chat (askAI.forget). */
    status: v.union(v.literal("active"), v.literal("archived"), v.literal("deleted")),
    deletedAt: v.optional(v.number()),
    /** The network the chat was started on: each network lists only its own chats. Older chats have none (askAI.ts). */
    network: v.optional(v.union(v.literal("sandbox"), v.literal("sepolia"))),
    /** The project the chat sits in (askAIProjects); none: it lists under Recents. */
    projectId: v.optional(v.id("askAIProjects")),
    /** When its owner pinned it: pinned chats list first, the newest pin on top. */
    pinnedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_thread", ["threadId"])
    .index("by_owner_status_updated", ["ownerSubject", "status", "updatedAt"])
    .index("by_project_status_updated", ["projectId", "status", "updatedAt"])
    .index("by_owner_pinned", ["ownerSubject", "pinnedAt"]),

  /**
   * A read-only link to a chat (`/share/<token>`, askAIChats.ts): it shows what the chat held at `sharedAt`, without
   * the messages still being written then (`unfinished`). A stopped link keeps its row and never opens again.
   */
  askAIShares: defineTable({
    token: v.string(),
    threadId: v.string(),
    ownerSubject: v.string(),
    title: v.string(),
    sharedAt: v.number(),
    unfinished: v.array(v.string()),
    stoppedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_token", ["token"])
    .index("by_thread_stopped", ["threadId", "stoppedAt"])
    .index("by_owner_stopped", ["ownerSubject", "stoppedAt"]),

  /**
   * Ask AI projects: a person's named group of chats on one network ("Uniswap", "Balancer"). Deleting one only hides it
   * ("deleted"); its chats go back to Recents and are never deleted (askAI.deleteProject).
   */
  askAIProjects: defineTable({
    ownerSubject: v.string(),
    name: v.string(),
    network: v.union(v.literal("sandbox"), v.literal("sepolia")),
    status: v.union(v.literal("active"), v.literal("deleted")),
    deletedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_owner_network_status_updated", ["ownerSubject", "network", "status", "updatedAt"]),

  /** Rich assistant-ui parts persisted alongside the Agent message text. */
  askAIMessageParts: defineTable({
    threadId: v.string(),
    messageId: v.string(),
    parts: v.any(),
    createdAt: v.number(),
  })
    .index("by_thread", ["threadId"])
    .index("by_message", ["messageId"]),

  askAIBudgetReservations: defineTable({
    ownerSubject: v.string(),
    tokens: v.number(),
    settled: v.boolean(),
    createdAt: v.number(),
  }).index("by_owner_created", ["ownerSubject", "createdAt"]),

  /** Bounded hourly token totals used by Ask AI quota reads instead of scanning every row. */
  askAICostBuckets: defineTable({
    ownerSubject: v.string(),
    bucketStart: v.number(),
    usedTokens: v.number(),
    reservedTokens: v.number(),
    updatedAt: v.number(),
  }).index("by_owner_bucket", ["ownerSubject", "bucketStart"]),

  /**
   * Ask AI's bot guard (lib/askAI/botGuard.ts), one row per sender (`s:<subject>`) or guest network
   * (`n:<salted IP hash>`): its last few minutes of messages (times, and a hash of longer texts) and any pause.
   */
  askAIBotGuard: defineTable({
    key: v.string(),
    /** `seconds`: a voice row's recordings (`v:` keys), how long each was. */
    recent: v.array(v.object({ at: v.number(), text: v.optional(v.string()), seconds: v.optional(v.number()) })),
    pausedUntil: v.optional(v.number()),
    pausedAt: v.optional(v.number()),
    pauseReason: v.optional(v.union(v.literal("burst"), v.literal("repeat"), v.literal("network"), v.literal("voice"), v.literal("stops"))),
    /** Unused: older rows of network pauses carry it. A pause is one sender's only. */
    pauseCoversMintsFrom: v.optional(v.number()),
    updatedAt: v.number(),
  }).index("by_key", ["key"]),

  /** The network a guest session was minted from, as a salted hash of its IP (never the IP itself). */
  askAIGuestOrigins: defineTable({
    guestSubject: v.string(),
    networkHash: v.string(),
    mintedAt: v.number(),
    /** Unused: older rows carry a salted hash of the session's device. Nothing is counted or paused by it. */
    deviceHash: v.optional(v.string()),
  }).index("by_guest", ["guestSubject"]),

  /** Reserved Ask AI tokens per UTC day, spread over a few shards: counted for the cost alarm, never a cap. */
  askAIGlobalTokenDays: defineTable({
    day: v.number(),
    shard: v.number(),
    tokens: v.number(),
  }).index("by_day_shard", ["day", "shard"]),

  /** Each cost alarm raised: one per UTC day and level (0.8, 1). */
  askAIGlobalTokenAlarms: defineTable({
    day: v.number(),
    fraction: v.number(),
    tokens: v.number(),
    at: v.number(),
  }).index("by_day_fraction", ["day", "fraction"]),

  /** Marks that legacy usage/reservations were folded into the bounded cost buckets. */
  askAIQuotaState: defineTable({
    ownerSubject: v.string(),
    initializedAt: v.number(),
  }).index("by_owner", ["ownerSubject"]),

  askAITurns: defineTable({
    capacityAttempts: v.optional(v.number()),
    nextCapacityRetryAt: v.optional(v.number()),
    /** Set while the turn waits in line for a place (askAIWaitingTurns); `slotId` is the place it was given. */
    waitingSince: v.optional(v.number()),
    slotId: v.optional(v.id("askAIGenerationSlots")),
    /** How often the model's provider was too busy for the answer and the turn went back to wait (askAI.waitForProvider). */
    providerRetries: v.optional(v.number()),
    /** How often the answer was started afresh after the provider broke it off mid-answer. */
    answerRestarts: v.optional(v.number()),
    /** A chat's first message alone: the title it gave the chat, which its answer's job replaces with a better one. */
    firstTitle: v.optional(v.string()),
    budgetReservationId: v.optional(v.id("askAIBudgetReservations")),
    timeoutOutcome: v.optional(
      v.union(
        v.literal("pending"),
        v.literal("completed"),
        v.literal("failed"),
        v.literal("timed_out"),
        v.literal("cancelled"),
      ),
    ),
    threadId: v.string(),
    ownerSubject: v.string(),
    clientRequestId: v.optional(v.string()),
    /** The signed-in wallet that asked; absent for a guest turn until `askAI.claimGuestThreads` moves it to a wallet. */
    wallet: v.optional(address),
    promptMessageId: v.string(),
    prompt: v.string(),
    /** The wallet's model choice for this turn: fast or thorough pin the tier, auto (or absent) routes by the prompt. */
    model: v.optional(v.union(v.literal("auto"), v.literal("fast"), v.literal("thorough"))),
    /** False when the wallet turned Aave data off: the turn runs without the Aave tools. */
    aaveData: v.optional(v.boolean()),
    /** Turns from before `askAITurnSnapshots` alone: what the asker's tab sent now sits there (lib/askAI/turnSnapshot.ts). */
    sandboxSnapshot: v.optional(sandboxSnapshotValidator),
    pageMarkets: v.optional(pageMarketsValidator),
    /** True when the asker's Memory switch was on: the answer may draw on their earlier chats. */
    memory: v.optional(v.boolean()),
    /** Files sent with the question (checked in askAI.enqueueTurn); the model sees them on this turn only. */
    imageStorageIds: v.optional(v.array(v.id("_storage"))),
    /** The asker's IANA time zone, from their browser; Ask AI answers times in it. */
    timeZone: v.optional(v.string()),
    /** Why a failed turn failed, when the reason is a server setting the asker should hear about (no model key). */
    failureCode: v.optional(v.literal("ASK_AI_NOT_CONFIGURED")),
    /** A running turn's last sign of life (askAI.touchRunningTurn): its watchdog counts from it, not from the claim. */
    lastProgressAt: v.optional(v.number()),
    /** Which run of the turn this is (1, then one more per Retry): an earlier run still at work can change nothing. */
    attempt: v.optional(v.number()),
    /** The run whose message was given back: an answer it still ends with is not kept. */
    refundedAttempt: v.optional(v.number()),
    status: v.union(
      v.literal("queued"),
      v.literal("running"),
      v.literal("failed"),
      v.literal("cancelled"),
      v.literal("complete"),
    ),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_owner_request", ["ownerSubject", "clientRequestId"])
    .index("by_prompt_message", ["promptMessageId"])
    .index("by_thread_status_created", ["threadId", "status", "createdAt"])
    .index("by_status_created", ["status", "createdAt"])
    .index("by_owner_status_created", ["ownerSubject", "status", "createdAt"])
    // The Ask AI Search pop-up: a wallet's own questions, by their words.
    .searchIndex("search_prompt", { searchField: "prompt", filterFields: ["ownerSubject"] })
    .index("by_wallet", ["wallet", "createdAt"]),

  /** What the asker's tab sent with a turn, kept apart: it is large, and only the turn's own reads need it. */
  askAITurnSnapshots: defineTable({
    turnId: v.id("askAITurns"),
    /** What the asker's tab shows of their positions (Sandbox, or a connected wallet's live read); the wallet tools answer from it. */
    sandboxSnapshot: v.optional(sandboxSnapshotValidator),
    /** A chain tab's market rows, as its Borrow, Earn and Loop pages show them; a market answer quotes them. */
    pageMarkets: v.optional(pageMarketsValidator),
  }).index("by_turn", ["turnId"]),

  /**
   * One row per job writing answers, spread over shards: the app-wide count of them (lib/askAI/generationSlots.ts).
   * `turnId` is the turn the job started with, `turnIds` the ones it is on now.
   */
  askAIGenerationSlots: defineTable({
    shard: v.number(),
    turnId: v.id("askAITurns"),
    turnIds: v.optional(v.array(v.id("askAITurns"))),
    takenAt: v.number(),
  })
    .index("by_shard", ["shard"])
    .index("by_turn", ["turnId"]),

  /** The turns waiting for a place while every job is taken, oldest question first in each shard. */
  askAIWaitingTurns: defineTable({
    shard: v.number(),
    askedAt: v.number(),
    turnId: v.id("askAITurns"),
  }).index("by_shard_asked", ["shard", "askedAt"]),

  /**
   * Files uploaded to Ask AI (askAI.generateImageUploadUrl): images, PDFs, documents, spreadsheets, text and code. A
   * row claims the file for its owner when a turn sends it. They are never deleted: they stay as part of the chat's
   * record.
   */
  askAIImages: defineTable({
    storageId: v.id("_storage"),
    ownerSubject: v.string(),
    threadId: v.string(),
    turnId: v.id("askAITurns"),
    /** The user message the image was sent with (askAI.messageImages). */
    promptMessageId: v.string(),
    contentType: v.string(),
    size: v.number(),
    /** The file's name as it was picked, for its chip in the chat (absent on images sent before 23 Dec 2026). */
    name: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_storage", ["storageId"])
    .index("by_thread", ["threadId"])
    .index("by_created", ["createdAt"]),

  /** Cached CoinGecko price history for Ask AI's price charts, one row per coin and range (lib/askAI/priceChart.ts). */
  askAIPriceCharts: defineTable({
    key: v.string(),
    coingeckoId: v.string(),
    range: v.union(v.literal("1D"), v.literal("7D"), v.literal("30D"), v.literal("90D"), v.literal("1Y")),
    points: v.array(v.object({ t: v.number(), v: v.number() })),
    fetchedAt: v.number(),
    /** Who served the points: "CoinGecko" or "DefiLlama" (absent on rows cached before 22 Dec 2026: CoinGecko). */
    source: v.optional(v.string()),
  }).index("by_key", ["key"]),

  /** Aave reads every asker shares for a minute, one row per request (lib/askAI/aaveMcp.ts). */
  askAIAaveReads: defineTable({
    key: v.string(),
    json: v.string(),
    fetchedAt: v.number(),
  }).index("by_key", ["key"]),

  askAIFeedback: defineTable({
    ownerSubject: v.string(),
    threadId: v.string(),
    messageId: v.string(),
    categories: v.array(v.string()),
    note: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_owner_message", ["ownerSubject", "messageId"])
    .index("by_thread", ["threadId"])
    .index("by_created_at", ["createdAt"]),

  askAIUsage: defineTable({
    ownerSubject: v.string(),
    threadId: v.string(),
    messageId: v.string(),
    model: v.string(),
    provider: v.string(),
    inputTokens: v.number(),
    outputTokens: v.number(),
    totalTokens: v.number(),
    createdAt: v.number(),
  })
    .index("by_owner_created", ["ownerSubject", "createdAt"])
    .index("by_message", ["messageId"]),

  askAITelemetry: defineTable({
    attemptId: v.optional(v.string()),
    timeoutOutcome: v.optional(
      v.union(v.literal("completed"), v.literal("failed"), v.literal("timed_out"), v.literal("cancelled")),
    ),
    ownerSubject: v.string(),
    threadId: v.string(),
    promptMessageId: v.string(),
    status: v.union(v.literal("complete"), v.literal("failed"), v.literal("cancelled")),
    model: v.optional(v.string()),
    provider: v.optional(v.string()),
    durationMs: v.number(),
    inputTokens: v.optional(v.number()),
    outputTokens: v.optional(v.number()),
    totalTokens: v.optional(v.number()),
    cacheReadTokens: v.optional(v.number()),
    cacheWriteTokens: v.optional(v.number()),
    serviceTier: v.optional(v.string()),
    tools: v.array(v.string()),
    routeIntent: v.optional(v.string()),
    toolBudget: v.optional(v.number()),
    error: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_attempt", ["attemptId"])
    .index("by_created", ["createdAt"])
    .index("by_status_created", ["status", "createdAt"])
    .index("by_owner_created", ["ownerSubject", "createdAt"]),

  /** Normalized cache populated only by external market-provider ingestion. */
  askAIMarketSnapshots: defineTable({
    // Only coingecko/defillama/aave are writable by current ingestion, but the legacy
    // literals must stay until prod rows are cleaned up — narrowing first makes Convex
    // reject the existing documents during schema validation.
    source: v.union(
      v.literal("coingecko"),
      v.literal("defillama"),
      v.literal("uniswap"),
      v.literal("curve"),
      v.literal("balancer"),
      v.literal("aave"),
    ),
    kind: v.union(v.literal("token_price"), v.literal("dex_pool"), v.literal("lending_market")),
    key: v.string(),
    payload: v.any(),
    sourceUpdatedAt: v.optional(v.number()),
    fetchedAt: v.number(),
    contentHash: v.optional(v.string()),
  })
    .index("by_source_kind_key", ["source", "kind", "key"])
    .index("by_kind_key", ["kind", "key"])
    .index("by_fetched_at", ["fetchedAt"]),

  askAIMarketProviderRuns: defineTable({
    // Historical run rows use the same legacy source set as market snapshots.
    source: v.union(
      v.literal("coingecko"),
      v.literal("defillama"),
      v.literal("uniswap"),
      v.literal("curve"),
      v.literal("balancer"),
      v.literal("aave"),
    ),
    status: v.union(v.literal("success"), v.literal("failed")),
    records: v.number(),
    error: v.optional(v.string()),
    startedAt: v.number(),
    completedAt: v.number(),
  })
    .index("by_source_completed", ["source", "completedAt"])
    .index("by_status_completed", ["status", "completedAt"]),

  /** Bounded latest ingestion health; one document per active market provider. */
  askAIMarketProviderState: defineTable({
    source: v.union(v.literal("defillama"), v.literal("aave")),
    status: v.union(v.literal("success"), v.literal("failed")),
    records: v.number(),
    inserted: v.number(),
    updated: v.number(),
    unchanged: v.number(),
    error: v.optional(v.string()),
    httpStatus: v.optional(v.number()),
    retryAt: v.optional(v.number()),
    startedAt: v.number(),
    completedAt: v.number(),
    lastCheckedAt: v.number(),
    lastChangedAt: v.optional(v.number()),
    lastSuccessAt: v.optional(v.number()),
    lastFailureAt: v.optional(v.number()),
  }).index("by_source", ["source"]),
});
