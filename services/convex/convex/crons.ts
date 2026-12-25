// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Schedules: current values every 5 minutes and the export pull every 3 per chain, and the 30-day log retention daily; expired
// SIWE sessions daily; the previous UTC day's liquidation and revenue rollups at 00:30; Merkl incentives and market
// risk scores hourly; every 5 minutes a check that each chain with open transaction intents has its tracker running
// (the tracker itself runs about once a block only while intents are open, intents.ts). Chains are those with a
// `deployments` row; a chain without one is skipped. The app features add: off-protocol token prices every 10 minutes
// (and a daily close), FX hourly, the Ask AI market cache (DefiLlama pools hourly, Aave markets twice an hour), an
// hourly sweep of stray Ask AI uploads and, every minute, a restart of Ask AI messages that lost their start.
// Notifications add the rate-change scan every 10 minutes and a daily rewards-ready sweep (alerts.ts).
// The team's weekly report email runs Mondays at 08:00 UTC (weeklyReport.ts).
// The per-chain jobs run on the chains of AVANA_CHAIN_IDS (lib/cronChains.ts). A deployment without AVANA_CHAIN_IDS (a
// development deployment) schedules no cron at all.

import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";
import { cronChains } from "./lib/cronChains";

const crons = cronJobs();
const chains = cronChains(process.env);

for (const { chainId, sampleSeconds, pullSeconds, merklCron } of chains) {
  crons.interval(`sample current values ${chainId}`, { seconds: sampleSeconds }, internal.ingest.sampler.refresh, { chainId });
  crons.interval(`pull export ${chainId}`, { seconds: pullSeconds }, internal.ingest.pull.pull, { chainId });
  crons.cron(`refresh merkl incentives ${chainId}`, merklCron, internal.incentives.refresh, { chainId });
}
if (chains.length > 0) {
  crons.interval("run Ask AI check-ins", { minutes: 10 }, internal.askAICheckins.run, {});
  crons.interval("restart waiting Ask AI turns", { minutes: 1 }, internal.askAI.restartWaitingTurns, {});
  crons.interval("wake intent trackers", { minutes: 5 }, internal.intents.wake, {});
  crons.cron("score market risk", "5 * * * *", internal.riskScores.score, {});
  crons.daily("roll up liquidations and revenue", { hourUTC: 0, minuteUTC: 30 }, internal.rollups.rollUp, {});
  crons.daily("prune expired SIWE sessions", { hourUTC: 3, minuteUTC: 20 }, internal.siweSessions.prune, {});

  crons.interval("refresh token prices", { minutes: 10 }, internal.tokenPrices.refreshPrices, {});
  crons.daily("snapshot daily token prices", { hourUTC: 23, minuteUTC: 58 }, internal.tokenPrices.snapshotDailyTokenPrices, {});
  crons.interval("refresh fx rates", { hours: 1 }, internal.fx.refreshFxRates, {});
  crons.cron("ask ai ingest defillama pools", "3 * * * *", internal.askAIIngestion.ingest, { source: "defillama" });
  crons.cron("ask ai ingest aave markets", "9,39 * * * *", internal.askAIIngestion.ingest, { source: "aave" });
  // Uploads that bypassed the app and that Ask AI never takes (a type off its list, or over 50 MB, unclaimed).
  crons.cron("sweep stray ask ai uploads", "27 * * * *", internal.askAI.sweepStrayUploads, {});

  crons.interval("notify rate changes", { minutes: 10 }, internal.alerts.scanRates, {});
  crons.daily("notify rewards ready", { hourUTC: 9, minuteUTC: 15 }, internal.alerts.sweepRewardsReady, {});
  crons.daily("prune notifications older than 90 days", { hourUTC: 3, minuteUTC: 40 }, internal.wallet.notifications.prune, {});

  // The team's weekly report email (weeklyReport.ts): two bounded reads and one email a week.
  crons.weekly("email the weekly report", { dayOfWeek: "monday", hourUTC: 8, minuteUTC: 0 }, internal.weeklyReport.sendWeeklyReport, {});
}

export default crons;
