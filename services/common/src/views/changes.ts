// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// What a log means for the remembered views (remembered.ts): which contracts to watch, and which answers a log ends.
// Every view the snapshot and the oracle details read belongs to a contract that logs each change of it, with one
// exception: interest accrues to a Hub asset's totals between logs (`forgetAccrued`). A log this file does not know
// ends every answer of the contract that emitted it, so an unknown event costs a read, never a wrong figure.

import { toEventSelector } from "viem";
import { lower } from "./client.ts";
import { type Answers, partsOf } from "./remembered.ts";

export interface ChangeLog {
  readonly address: string;
  readonly topics: readonly string[];
}

/** What each watched contract is. A price feed's logs come from its aggregator, not from the proxy the reads call. */
export interface Watched {
  readonly hubs: ReadonlySet<string>;
  readonly rateStrategies: ReadonlySet<string>;
  /** Aggregator → the feeds (proxies) that answer from it. */
  readonly feeds: ReadonlyMap<string, readonly string[]>;
  /** Spokes, their AaveOracles and the RiskModules. */
  readonly settings: ReadonlySet<string>;
}

const ANSWER_UPDATED = toEventSelector("AnswerUpdated(int256,uint256,uint256)");
const PREMIUM_DELTA = "(int256,int256,uint256)";
/** What a Spoke logs for one user's position: none of it changes a view the snapshot reads from the Spoke. */
const USER_EVENTS: ReadonlySet<string> = new Set(
  [
    "Supply(uint256,address,address,uint256,uint256)",
    "Withdraw(uint256,address,address,uint256,uint256)",
    "Borrow(uint256,address,address,uint256,uint256)",
    `Repay(uint256,address,address,uint256,uint256,${PREMIUM_DELTA})`,
    `LiquidationCall(uint256,uint256,address,address,bool,uint256,uint256,${PREMIUM_DELTA},uint256,uint256,uint256)`,
    `ReportDeficit(uint256,address,uint256,${PREMIUM_DELTA})`,
    "SetUsingAsCollateral(uint256,address,address,bool)",
    "UpdateUserRiskPremium(address,uint256)",
    "RefreshAllUserDynamicConfig(address)",
    "RefreshSingleUserDynamicConfig(address,uint256)",
    "SetUserPositionManager(address,address,bool)",
    `RefreshPremiumDebt(uint256,address,${PREMIUM_DELTA})`,
  ].map((e) => toEventSelector(e)),
);
const PRICE_VIEWS: ReadonlySet<string> = new Set(["latestRoundData", "getReservePrice", "getReserveSource", "latestAnswer", "getPrices"]);
/** A Hub asset's views that interest moves without a log. */
const ACCRUING_VIEWS: ReadonlySet<string> = new Set(["getAddedAssets", "getAssetOwed", "getAssetAccruedFees", "getAssetDrawnIndex", "getSpokeAddedAssets", "getSpokeTotalOwed"]);
/** Views fixed when a contract or a listing is made: never asked again until the deployment itself changes. */
const FIXED_VIEWS: ReadonlySet<string> = new Set(["symbol", "decimals", "description", "tokens", "reserveIds", "aaveOracle", "referenceSpoke", "getAssetUnderlyingAndDecimals", "getSpokeAddress"]);

export const isFixedView = (key: string): boolean => FIXED_VIEWS.has(partsOf(key).functionName);
/** Views whose answer moves with prices and use; the others change with a setting (they are stored apart). */
export const isLiveView = (key: string): boolean => {
  const { functionName } = partsOf(key);
  return (PRICE_VIEWS.has(functionName) && functionName !== "getReserveSource") || ACCRUING_VIEWS.has(functionName) || LIVE_HUB_VIEWS.has(functionName);
};
const LIVE_HUB_VIEWS: ReadonlySet<string> = new Set(["getAddedShares", "getAssetLiquidity", "getAssetDeficitRay", "getAssetDrawnRate", "getSpoke"]);

/** The contracts whose logs can end a remembered answer, from the answers themselves and the deployment. */
export function watchedOf(answers: Answers, dep: { hubs: readonly { address: string }[]; lendSpokes: readonly string[]; cdpSpokes: readonly { address: string }[]; markets: readonly { riskModule: string }[] }): Watched {
  const feeds = new Map<string, string[]>();
  const rateStrategies = new Set<string>();
  const settings = new Set([...dep.lendSpokes, ...dep.cdpSpokes.map((s) => s.address), ...dep.markets.map((m) => m.riskModule)].map(lower) as string[]);
  for (const [key, value] of answers) {
    const { address, functionName } = partsOf(key);
    if (functionName === "aggregator") feeds.set(lower(value as string), [...(feeds.get(lower(value as string)) ?? []), address]);
    else if (functionName === "ORACLE") settings.add(lower(value as string));
    else if (functionName === "getAssetConfig") rateStrategies.add(lower((value as { irStrategy: string }).irStrategy));
  }
  return { hubs: new Set(dep.hubs.map((h) => lower(h.address))), rateStrategies, feeds, settings };
}

export const addressesOf = (w: Watched): string[] => [...new Set([...w.hubs, ...w.rateStrategies, ...w.feeds.keys(), ...w.settings])];

/** Forgets what `logs` (in chain order) changed. Returns how many answers ended. */
export function forgetChanged(answers: Answers, logs: readonly ChangeLog[], watched: Watched): number {
  /** Hub → asset IDs whose views ended, null for all of them. */
  const hubAssets = new Map<string, Set<string> | null>();
  const contracts = new Set<string>();
  const rounds = new Map<string, bigint>();
  let prices = false;
  const endAsset = (hub: string, assetId: string | undefined) => {
    const known = hubAssets.get(hub);
    if (known === null) return;
    hubAssets.set(hub, assetId === undefined ? null : (known ?? new Set<string>()).add(BigInt(assetId).toString()));
  };
  for (const log of logs) {
    const address = lower(log.address);
    const [event, first, second] = log.topics;
    // Every event of a Hub names its asset first; an access-manager change has no topic and ends them all.
    if (watched.hubs.has(address)) endAsset(address, first);
    else if (watched.feeds.has(address)) {
      if (event === ANSWER_UPDATED && first) rounds.set(address, BigInt.asIntN(256, BigInt(first)));
    } else if (watched.rateStrategies.has(address)) {
      contracts.add(address);
      if (first && second) endAsset(`0x${first.slice(-40)}`, second);
    } else if (watched.settings.has(address) && !USER_EVENTS.has(event ?? "")) {
      contracts.add(address);
      prices = true;
    }
  }
  // A feed's new round always ends its own answer; the prices made from it end only when the answer is another one.
  const reportedFeeds = new Set<string>();
  const movedFeeds = new Set<string>();
  for (const [aggregator, answer] of rounds) {
    for (const feed of watched.feeds.get(aggregator)!) {
      reportedFeeds.add(feed);
      const known = answers.get(`${feed} latestRoundData `) as readonly bigint[] | undefined;
      if (known?.[1] !== answer) movedFeeds.add(feed);
    }
  }
  const movedReserves = new Set<string>();
  const lpReserves = new Map<string, { ids?: readonly bigint[]; oracle?: string }>();
  if (movedFeeds.size > 0) {
    for (const [key, value] of answers) {
      const { address, functionName, args } = partsOf(key);
      if (functionName === "getReserveSource" && movedFeeds.has(lower(value as string))) movedReserves.add(`${address} ${args[0]}`);
      if (functionName === "reserveIds") lpReserves.set(address, { ...lpReserves.get(address), ids: value as readonly bigint[] });
      if (functionName === "aaveOracle") lpReserves.set(address, { ...lpReserves.get(address), oracle: lower(value as string) });
    }
  }
  const movedLp = (address: string) => {
    const lp = lpReserves.get(address);
    return !lp?.ids || !lp.oracle || lp.ids.some((id) => movedReserves.has(`${lp.oracle} ${id}`));
  };
  let ended = 0;
  for (const key of [...answers.keys()]) {
    const { address, functionName, args } = partsOf(key);
    const assets = hubAssets.get(address);
    const ends =
      contracts.has(address) ||
      (hubAssets.has(address) && (assets === null || args.length === 0 || assets!.has(args[0]!))) ||
      (prices && PRICE_VIEWS.has(functionName)) ||
      (functionName === "latestRoundData" && reportedFeeds.has(address)) ||
      (functionName === "getReservePrice" && movedReserves.has(`${address} ${args[0]}`)) ||
      (movedFeeds.size > 0 && (functionName === "latestAnswer" || functionName === "getPrices") && movedLp(address));
    if (ends && !(FIXED_VIEWS.has(functionName) && !contracts.has(address))) {
      answers.delete(key);
      ended++;
    }
  }
  return ended;
}

/** Forgets the totals of every Hub asset with debt: interest moved them since they were read. */
export function forgetAccrued(answers: Answers): number {
  const owing = new Set<string>();
  for (const [key, value] of answers) {
    const { address, functionName, args } = partsOf(key);
    if (functionName === "getAssetOwed" && (value as readonly bigint[]).some((x) => x > 0n)) owing.add(`${address} ${args[0]}`);
  }
  return forget(answers, (address, fn, args) => ACCRUING_VIEWS.has(fn) && owing.has(`${address} ${args[0]}`));
}

/** Forgets every answer but the fixed ones: the daily read that would correct anything a missed log left behind. */
export const forgetAll = (answers: Answers): number => forget(answers, (_, fn) => !FIXED_VIEWS.has(fn));

/**
 * Forgets the prices and totals: what the sampler asks again on a clock, in case a log never came. Each feed's
 * aggregator goes with them, so one that moved is watched again.
 */
export const forgetLive = (answers: Answers): number => {
  let ended = 0;
  for (const key of [...answers.keys()]) if ((isLiveView(key) || partsOf(key).functionName === "aggregator") && answers.delete(key)) ended++;
  return ended;
};

function forget(answers: Answers, ends: (address: string, functionName: string, args: readonly string[]) => boolean): number {
  let ended = 0;
  for (const key of [...answers.keys()]) {
    const { address, functionName, args } = partsOf(key);
    if (ends(address, functionName, args) && answers.delete(key)) ended++;
  }
  return ended;
}
