/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as alerts from "../alerts.js";
import type * as allocation from "../allocation.js";
import type * as askAI from "../askAI.js";
import type * as askAIAgent from "../askAIAgent.js";
import type * as askAIAgentTools from "../askAIAgentTools.js";
import type * as askAICheckins from "../askAICheckins.js";
import type * as askAIIngestion from "../askAIIngestion.js";
import type * as askAIRag from "../askAIRag.js";
import type * as askAITelemetry from "../askAITelemetry.js";
import type * as askAITools from "../askAITools.js";
import type * as askAIVoice from "../askAIVoice.js";
import type * as borrow_content from "../borrow/content.js";
import type * as borrow_interestRateModel from "../borrow/interestRateModel.js";
import type * as borrow_liquidationRisk from "../borrow/liquidationRisk.js";
import type * as borrow_markets from "../borrow/markets.js";
import type * as borrow_poolBorrowables from "../borrow/poolBorrowables.js";
import type * as borrow_riskAssessment from "../borrow/riskAssessment.js";
import type * as borrow_riskParameters from "../borrow/riskParameters.js";
import type * as borrow_scope from "../borrow/scope.js";
import type * as codedError from "../codedError.js";
import type * as collateralMarkets from "../collateralMarkets.js";
import type * as contractAddresses from "../contractAddresses.js";
import type * as crons from "../crons.js";
import type * as deployments from "../deployments.js";
import type * as detailHydration from "../detailHydration.js";
import type * as detailWorld from "../detailWorld.js";
import type * as details from "../details.js";
import type * as edgeSnapshot from "../edgeSnapshot.js";
import type * as faucetGrants from "../faucetGrants.js";
import type * as frontendFee from "../frontendFee.js";
import type * as fx from "../fx.js";
import type * as holders from "../holders.js";
import type * as http from "../http.js";
import type * as hubAssets from "../hubAssets.js";
import type * as hubs from "../hubs.js";
import type * as incentives from "../incentives.js";
import type * as ingest_apply from "../ingest/apply.js";
import type * as ingest_poolHistory from "../ingest/poolHistory.js";
import type * as ingest_pull from "../ingest/pull.js";
import type * as ingest_sampler from "../ingest/sampler.js";
import type * as intents from "../intents.js";
import type * as kept from "../kept.js";
import type * as lend_content from "../lend/content.js";
import type * as lend_interestRateModel from "../lend/interestRateModel.js";
import type * as lend_markets from "../lend/markets.js";
import type * as lend_riskAssessment from "../lend/riskAssessment.js";
import type * as lend_riskParameters from "../lend/riskParameters.js";
import type * as lib_aboutContracts from "../lib/aboutContracts.js";
import type * as lib_accounts from "../lib/accounts.js";
import type * as lib_activity from "../lib/activity.js";
import type * as lib_askAI_aaveMcp from "../lib/askAI/aaveMcp.js";
import type * as lib_askAI_aaveRouting from "../lib/askAI/aaveRouting.js";
import type * as lib_askAI_aaveTools from "../lib/askAI/aaveTools.js";
import type * as lib_askAI_actionIntent from "../lib/askAI/actionIntent.js";
import type * as lib_askAI_actionTools from "../lib/askAI/actionTools.js";
import type * as lib_askAI_agentInstructions from "../lib/askAI/agentInstructions.js";
import type * as lib_askAI_cardPolicy from "../lib/askAI/cardPolicy.js";
import type * as lib_askAI_chainSnapshot from "../lib/askAI/chainSnapshot.js";
import type * as lib_askAI_chatProtocol from "../lib/askAI/chatProtocol.js";
import type * as lib_askAI_config from "../lib/askAI/config.js";
import type * as lib_askAI_domainGate from "../lib/askAI/domainGate.js";
import type * as lib_askAI_grounding from "../lib/askAI/grounding.js";
import type * as lib_askAI_modeRun from "../lib/askAI/modeRun.js";
import type * as lib_askAI_pledge from "../lib/askAI/pledge.js";
import type * as lib_askAI_positionContext from "../lib/askAI/positionContext.js";
import type * as lib_askAI_priceChart from "../lib/askAI/priceChart.js";
import type * as lib_askAI_projectionWindow from "../lib/askAI/projectionWindow.js";
import type * as lib_askAI_providers_contracts from "../lib/askAI/providers/contracts.js";
import type * as lib_askAI_providers_liveAdapters from "../lib/askAI/providers/liveAdapters.js";
import type * as lib_askAI_providers_registry from "../lib/askAI/providers/registry.js";
import type * as lib_askAI_queueBackoff from "../lib/askAI/queueBackoff.js";
import type * as lib_askAI_requestPolicy from "../lib/askAI/requestPolicy.js";
import type * as lib_askAI_sandboxSnapshot from "../lib/askAI/sandboxSnapshot.js";
import type * as lib_askAI_serverConfig from "../lib/askAI/serverConfig.js";
import type * as lib_askAI_sources from "../lib/askAI/sources.js";
import type * as lib_askAI_symbols from "../lib/askAI/symbols.js";
import type * as lib_askAI_threadTitle from "../lib/askAI/threadTitle.js";
import type * as lib_askAI_widgets from "../lib/askAI/widgets.js";
import type * as lib_backfill from "../lib/backfill.js";
import type * as lib_charts from "../lib/charts.js";
import type * as lib_clientQuests from "../lib/clientQuests.js";
import type * as lib_cronChains from "../lib/cronChains.js";
import type * as lib_digest from "../lib/digest.js";
import type * as lib_edgeSnapshotPath from "../lib/edgeSnapshotPath.js";
import type * as lib_explorer from "../lib/explorer.js";
import type * as lib_exportClient from "../lib/exportClient.js";
import type * as lib_exportPage from "../lib/exportPage.js";
import type * as lib_feePoints from "../lib/feePoints.js";
import type * as lib_fees from "../lib/fees.js";
import type * as lib_format from "../lib/format.js";
import type * as lib_grantActivity from "../lib/grantActivity.js";
import type * as lib_holders from "../lib/holders.js";
import type * as lib_hubViews from "../lib/hubViews.js";
import type * as lib_incentives from "../lib/incentives.js";
import type * as lib_intents from "../lib/intents.js";
import type * as lib_keeperHealth from "../lib/keeperHealth.js";
import type * as lib_loop from "../lib/loop.js";
import type * as lib_loopIngest from "../lib/loopIngest.js";
import type * as lib_membership from "../lib/membership.js";
import type * as lib_metadata from "../lib/metadata.js";
import type * as lib_notifications from "../lib/notifications.js";
import type * as lib_pages from "../lib/pages.js";
import type * as lib_pledgeCounts from "../lib/pledgeCounts.js";
import type * as lib_poolBands from "../lib/poolBands.js";
import type * as lib_poolKeyStats from "../lib/poolKeyStats.js";
import type * as lib_preferences from "../lib/preferences.js";
import type * as lib_redemption from "../lib/redemption.js";
import type * as lib_redemptionRules from "../lib/redemptionRules.js";
import type * as lib_referrals from "../lib/referrals.js";
import type * as lib_rewards from "../lib/rewards.js";
import type * as lib_riskInputs from "../lib/riskInputs.js";
import type * as lib_riskModule from "../lib/riskModule.js";
import type * as lib_riskScore from "../lib/riskScore.js";
import type * as lib_riskTotals from "../lib/riskTotals.js";
import type * as lib_riskViews from "../lib/riskViews.js";
import type * as lib_rollups from "../lib/rollups.js";
import type * as lib_rpc from "../lib/rpc.js";
import type * as lib_seedHistory from "../lib/seedHistory.js";
import type * as lib_shareReads from "../lib/shareReads.js";
import type * as lib_supportEmail from "../lib/supportEmail.js";
import type * as lib_swapContracts from "../lib/swapContracts.js";
import type * as lib_uiTypes from "../lib/uiTypes.js";
import type * as lib_wallet from "../lib/wallet.js";
import type * as lib_walletActivity from "../lib/walletActivity.js";
import type * as lib_webPush from "../lib/webPush.js";
import type * as lib_windows from "../lib/windows.js";
import type * as liquidity from "../liquidity.js";
import type * as listing_load from "../listing/load.js";
import type * as listing_store from "../listing/store.js";
import type * as loop from "../loop.js";
import type * as marketContent from "../marketContent.js";
import type * as markets from "../markets.js";
import type * as migrations_marketContentText from "../migrations/marketContentText.js";
import type * as migrations_marketVisuals from "../migrations/marketVisuals.js";
import type * as migrations_perWallet from "../migrations/perWallet.js";
import type * as migrations_scaleTotals from "../migrations/scaleTotals.js";
import type * as model from "../model.js";
import type * as onboarding from "../onboarding.js";
import type * as oracle from "../oracle.js";
import type * as poolBalances from "../poolBalances.js";
import type * as prices from "../prices.js";
import type * as rateLimits from "../rateLimits.js";
import type * as riskScores from "../riskScores.js";
import type * as rollups from "../rollups.js";
import type * as seed_sepoliaHistory from "../seed/sepoliaHistory.js";
import type * as series from "../series.js";
import type * as siweSessions from "../siweSessions.js";
import type * as spokeReserves from "../spokeReserves.js";
import type * as support from "../support.js";
import type * as tokenPrices from "../tokenPrices.js";
import type * as wallet_account from "../wallet/account.js";
import type * as wallet_activity from "../wallet/activity.js";
import type * as wallet_backfill from "../wallet/backfill.js";
import type * as wallet_backfillStore from "../wallet/backfillStore.js";
import type * as wallet_clientQuests from "../wallet/clientQuests.js";
import type * as wallet_history from "../wallet/history.js";
import type * as wallet_live from "../wallet/live.js";
import type * as wallet_membership from "../wallet/membership.js";
import type * as wallet_notifications from "../wallet/notifications.js";
import type * as wallet_pinnedMarkets from "../wallet/pinnedMarkets.js";
import type * as wallet_positions from "../wallet/positions.js";
import type * as wallet_productBalances from "../wallet/productBalances.js";
import type * as wallet_profiles from "../wallet/profiles.js";
import type * as wallet_push from "../wallet/push.js";
import type * as wallet_redemptions from "../wallet/redemptions.js";
import type * as wallet_referrals from "../wallet/referrals.js";
import type * as wallet_rewards from "../wallet/rewards.js";
import type * as wallet_snapshots from "../wallet/snapshots.js";
import type * as wallet_tab from "../wallet/tab.js";
import type * as walletAuth from "../walletAuth.js";
import type * as weeklyReport from "../weeklyReport.js";
import type * as windows from "../windows.js";
import type * as writeRateLimit from "../writeRateLimit.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  alerts: typeof alerts;
  allocation: typeof allocation;
  askAI: typeof askAI;
  askAIAgent: typeof askAIAgent;
  askAIAgentTools: typeof askAIAgentTools;
  askAICheckins: typeof askAICheckins;
  askAIIngestion: typeof askAIIngestion;
  askAIRag: typeof askAIRag;
  askAITelemetry: typeof askAITelemetry;
  askAITools: typeof askAITools;
  askAIVoice: typeof askAIVoice;
  "borrow/content": typeof borrow_content;
  "borrow/interestRateModel": typeof borrow_interestRateModel;
  "borrow/liquidationRisk": typeof borrow_liquidationRisk;
  "borrow/markets": typeof borrow_markets;
  "borrow/poolBorrowables": typeof borrow_poolBorrowables;
  "borrow/riskAssessment": typeof borrow_riskAssessment;
  "borrow/riskParameters": typeof borrow_riskParameters;
  "borrow/scope": typeof borrow_scope;
  codedError: typeof codedError;
  collateralMarkets: typeof collateralMarkets;
  contractAddresses: typeof contractAddresses;
  crons: typeof crons;
  deployments: typeof deployments;
  detailHydration: typeof detailHydration;
  detailWorld: typeof detailWorld;
  details: typeof details;
  edgeSnapshot: typeof edgeSnapshot;
  faucetGrants: typeof faucetGrants;
  frontendFee: typeof frontendFee;
  fx: typeof fx;
  holders: typeof holders;
  http: typeof http;
  hubAssets: typeof hubAssets;
  hubs: typeof hubs;
  incentives: typeof incentives;
  "ingest/apply": typeof ingest_apply;
  "ingest/poolHistory": typeof ingest_poolHistory;
  "ingest/pull": typeof ingest_pull;
  "ingest/sampler": typeof ingest_sampler;
  intents: typeof intents;
  kept: typeof kept;
  "lend/content": typeof lend_content;
  "lend/interestRateModel": typeof lend_interestRateModel;
  "lend/markets": typeof lend_markets;
  "lend/riskAssessment": typeof lend_riskAssessment;
  "lend/riskParameters": typeof lend_riskParameters;
  "lib/aboutContracts": typeof lib_aboutContracts;
  "lib/accounts": typeof lib_accounts;
  "lib/activity": typeof lib_activity;
  "lib/askAI/aaveMcp": typeof lib_askAI_aaveMcp;
  "lib/askAI/aaveRouting": typeof lib_askAI_aaveRouting;
  "lib/askAI/aaveTools": typeof lib_askAI_aaveTools;
  "lib/askAI/actionIntent": typeof lib_askAI_actionIntent;
  "lib/askAI/actionTools": typeof lib_askAI_actionTools;
  "lib/askAI/agentInstructions": typeof lib_askAI_agentInstructions;
  "lib/askAI/cardPolicy": typeof lib_askAI_cardPolicy;
  "lib/askAI/chainSnapshot": typeof lib_askAI_chainSnapshot;
  "lib/askAI/chatProtocol": typeof lib_askAI_chatProtocol;
  "lib/askAI/config": typeof lib_askAI_config;
  "lib/askAI/domainGate": typeof lib_askAI_domainGate;
  "lib/askAI/grounding": typeof lib_askAI_grounding;
  "lib/askAI/modeRun": typeof lib_askAI_modeRun;
  "lib/askAI/pledge": typeof lib_askAI_pledge;
  "lib/askAI/positionContext": typeof lib_askAI_positionContext;
  "lib/askAI/priceChart": typeof lib_askAI_priceChart;
  "lib/askAI/projectionWindow": typeof lib_askAI_projectionWindow;
  "lib/askAI/providers/contracts": typeof lib_askAI_providers_contracts;
  "lib/askAI/providers/liveAdapters": typeof lib_askAI_providers_liveAdapters;
  "lib/askAI/providers/registry": typeof lib_askAI_providers_registry;
  "lib/askAI/queueBackoff": typeof lib_askAI_queueBackoff;
  "lib/askAI/requestPolicy": typeof lib_askAI_requestPolicy;
  "lib/askAI/sandboxSnapshot": typeof lib_askAI_sandboxSnapshot;
  "lib/askAI/serverConfig": typeof lib_askAI_serverConfig;
  "lib/askAI/sources": typeof lib_askAI_sources;
  "lib/askAI/symbols": typeof lib_askAI_symbols;
  "lib/askAI/threadTitle": typeof lib_askAI_threadTitle;
  "lib/askAI/widgets": typeof lib_askAI_widgets;
  "lib/backfill": typeof lib_backfill;
  "lib/charts": typeof lib_charts;
  "lib/clientQuests": typeof lib_clientQuests;
  "lib/cronChains": typeof lib_cronChains;
  "lib/digest": typeof lib_digest;
  "lib/edgeSnapshotPath": typeof lib_edgeSnapshotPath;
  "lib/explorer": typeof lib_explorer;
  "lib/exportClient": typeof lib_exportClient;
  "lib/exportPage": typeof lib_exportPage;
  "lib/feePoints": typeof lib_feePoints;
  "lib/fees": typeof lib_fees;
  "lib/format": typeof lib_format;
  "lib/grantActivity": typeof lib_grantActivity;
  "lib/holders": typeof lib_holders;
  "lib/hubViews": typeof lib_hubViews;
  "lib/incentives": typeof lib_incentives;
  "lib/intents": typeof lib_intents;
  "lib/keeperHealth": typeof lib_keeperHealth;
  "lib/loop": typeof lib_loop;
  "lib/loopIngest": typeof lib_loopIngest;
  "lib/membership": typeof lib_membership;
  "lib/metadata": typeof lib_metadata;
  "lib/notifications": typeof lib_notifications;
  "lib/pages": typeof lib_pages;
  "lib/pledgeCounts": typeof lib_pledgeCounts;
  "lib/poolBands": typeof lib_poolBands;
  "lib/poolKeyStats": typeof lib_poolKeyStats;
  "lib/preferences": typeof lib_preferences;
  "lib/redemption": typeof lib_redemption;
  "lib/redemptionRules": typeof lib_redemptionRules;
  "lib/referrals": typeof lib_referrals;
  "lib/rewards": typeof lib_rewards;
  "lib/riskInputs": typeof lib_riskInputs;
  "lib/riskModule": typeof lib_riskModule;
  "lib/riskScore": typeof lib_riskScore;
  "lib/riskTotals": typeof lib_riskTotals;
  "lib/riskViews": typeof lib_riskViews;
  "lib/rollups": typeof lib_rollups;
  "lib/rpc": typeof lib_rpc;
  "lib/seedHistory": typeof lib_seedHistory;
  "lib/shareReads": typeof lib_shareReads;
  "lib/supportEmail": typeof lib_supportEmail;
  "lib/swapContracts": typeof lib_swapContracts;
  "lib/uiTypes": typeof lib_uiTypes;
  "lib/wallet": typeof lib_wallet;
  "lib/walletActivity": typeof lib_walletActivity;
  "lib/webPush": typeof lib_webPush;
  "lib/windows": typeof lib_windows;
  liquidity: typeof liquidity;
  "listing/load": typeof listing_load;
  "listing/store": typeof listing_store;
  loop: typeof loop;
  marketContent: typeof marketContent;
  markets: typeof markets;
  "migrations/marketContentText": typeof migrations_marketContentText;
  "migrations/marketVisuals": typeof migrations_marketVisuals;
  "migrations/perWallet": typeof migrations_perWallet;
  "migrations/scaleTotals": typeof migrations_scaleTotals;
  model: typeof model;
  onboarding: typeof onboarding;
  oracle: typeof oracle;
  poolBalances: typeof poolBalances;
  prices: typeof prices;
  rateLimits: typeof rateLimits;
  riskScores: typeof riskScores;
  rollups: typeof rollups;
  "seed/sepoliaHistory": typeof seed_sepoliaHistory;
  series: typeof series;
  siweSessions: typeof siweSessions;
  spokeReserves: typeof spokeReserves;
  support: typeof support;
  tokenPrices: typeof tokenPrices;
  "wallet/account": typeof wallet_account;
  "wallet/activity": typeof wallet_activity;
  "wallet/backfill": typeof wallet_backfill;
  "wallet/backfillStore": typeof wallet_backfillStore;
  "wallet/clientQuests": typeof wallet_clientQuests;
  "wallet/history": typeof wallet_history;
  "wallet/live": typeof wallet_live;
  "wallet/membership": typeof wallet_membership;
  "wallet/notifications": typeof wallet_notifications;
  "wallet/pinnedMarkets": typeof wallet_pinnedMarkets;
  "wallet/positions": typeof wallet_positions;
  "wallet/productBalances": typeof wallet_productBalances;
  "wallet/profiles": typeof wallet_profiles;
  "wallet/push": typeof wallet_push;
  "wallet/redemptions": typeof wallet_redemptions;
  "wallet/referrals": typeof wallet_referrals;
  "wallet/rewards": typeof wallet_rewards;
  "wallet/snapshots": typeof wallet_snapshots;
  "wallet/tab": typeof wallet_tab;
  walletAuth: typeof walletAuth;
  weeklyReport: typeof weeklyReport;
  windows: typeof windows;
  writeRateLimit: typeof writeRateLimit;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  agent: import("@convex-dev/agent/_generated/component.js").ComponentApi<"agent">;
  rag: import("@convex-dev/rag/_generated/component.js").ComponentApi<"rag">;
  rateLimiter: import("@convex-dev/rate-limiter/_generated/component.js").ComponentApi<"rateLimiter">;
};
