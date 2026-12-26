// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The bot runner: loads its configuration and the LiquidationBot's keystore signer, starts the kill switch and the
// metrics endpoint, then runs one pass per poll interval over every integration of the release manifest. Any startup
// failure stops the process before it can sign.
//
//   AVANA_MANIFEST=/manifests/base-v1.0.0.json LIQUIDATION_BOT_RPC_URL=... LIQUIDATION_BOT_CHAIN_ID=8453 \
//   LIQUIDATION_BOT_KEYSTORE=/keys/avana-liquidator LIQUIDATION_BOT_PASSWORD_FILE=/run/secrets/liquidator \
//   KEEPER_HALT_STATE_PATH=/data/halt.json npm start

import { createServer } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { readFileSync } from "node:fs";
import { type PublicClient, createPublicClient, createWalletClient, defineChain, fallback, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { decryptKeystore } from "@avana/services-common/keystore";
import { FREE_SOURCE_RPC_URL, FeedMirror, type MirrorConfig, OCR2_ABI, mirrorAlerts } from "./feedMirror.ts";
import { AccountSet, CowInventory, LiquidationBot, loadSigner, multicallBatch, viemChain } from "@avana/liquidator/bot";
import { monitorSink, teeSink } from "./monitorSink.ts";
import { HealthBook, healthPoster, recordingChain } from "./healthSink.ts";
import { uptimeHeartbeat } from "./uptimeHeartbeat.ts";
import { integrationsOf, loadRunnerConfig, spokeDebtReservesOf } from "./config.ts";
import { readHalt, startKillSwitch } from "./killSwitch.ts";
import { type Head, type Instance, type StreamRead, Runner, instanceConfig } from "./runner.ts";
import { IndexerStream, PAGES_PER_PASS, accountsFromRecords, liquidationsFromRecords, readStreamKey } from "./stream.ts";
import { SupplySync } from "./supplySync.ts";
import type { Alert } from "./alerts.ts";

const DISCOVERY_INTERVAL_MS = 60_000;

/** A public client whose same-tick reads go out as one Multicall3 call where the chain has it. */
function batchedClient(rpcUrl: string, chainId: number): PublicClient {
  const mc = multicallBatch(chainId);
  return createPublicClient({
    chain: { id: chainId, name: `chain-${chainId}`, nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [rpcUrl] } }, contracts: mc.contracts },
    transport: http(rpcUrl),
    ...(mc.batch ? { batch: mc.batch } : {}),
  }) as PublicClient;
}

const log = (message: string, fields: Record<string, unknown> = {}) =>
  console.log(JSON.stringify({ t: new Date().toISOString(), type: "keeper", message, ...fields }, (_, v) => (typeof v === "bigint" ? v.toString() : v)));

process.on("uncaughtException", (e) => {
  log("fatal", { message: e.message });
  process.exit(1);
});
process.on("unhandledRejection", (e) => {
  log("fatal", { message: e instanceof Error ? e.message : String(e) });
  process.exit(1);
});

async function main(): Promise<void> {
  const config = loadRunnerConfig(process.env);
  const { settings, manifest } = config;
  const signer = await loadSigner(settings.keystore, settings.passwordFile);
  const chain = viemChain(settings.rpcUrl, settings.chainId, signer);
  const reserves = spokeDebtReservesOf(manifest);
  // The bots' health reads are noted for the health reports to Convex when those are configured.
  const healthBook = config.health ? new HealthBook() : null;
  const botChain = healthBook ? recordingChain(chain, healthBook) : chain;
  const health = config.health ? healthPoster(config.health, { log: (r) => log("healthSink", r) }) : null;
  const uptime = config.uptimeHeartbeatUrl ? uptimeHeartbeat(config.uptimeHeartbeatUrl, { log: (r) => log("uptimeHeartbeat", r) }) : null;
  // One inventory for the signer's wallet, shared by every integration's bot.
  const inventory = settings.cow ? new CowInventory(settings.cow, settings.chainId, chain, signer, undefined, log) : null;
  const integrations = integrationsOf(manifest, signer.address);
  // One account discovery for every integration: one head read and one log query over all the adapters, once a minute.
  const discovery = new AccountSet(chain, integrations.map((x) => x.aaveAdapter), BigInt(Math.min(...manifest.avana.integrations.map((i) => i.aaveAdapter.startBlock))), 10_000n, DISCOVERY_INTERVAL_MS);
  const instances: Instance[] = integrations.map((x) => ({
    integrationId: x.integrationId,
    adapter: x.aaveAdapter.toLowerCase(),
    bot: new LiquidationBot(botChain, instanceConfig(settings, x, reserves), signer.address, (m, f) => log(m, { integrationId: x.integrationId, ...f }), inventory ?? undefined),
    // New accounts are looked for once a minute over all adapters at once, not per integration per pass: those log
    // queries were most of the keeper's RPC use. The indexer stream, when set, replaces this read.
    rpcAccounts: { refresh: () => discovery.refreshFor(x.aaveAdapter) },
  }));
  if (!manifest.roles.keepers.some((k) => k.toLowerCase() === signer.address.toLowerCase())) {
    log("warning: this signer is not in the RiskModules' keeper registry of the manifest", { signer: signer.address });
  }

  const state = { halted: readHalt(config.haltStatePath) };
  if (config.killSwitch) startKillSwitch({ ...config.killSwitch, statePath: config.haltStatePath }, state, (halted, by) => log(halted ? "halted" : "resumed", { by }));

  const logSink = { send: async (a: Alert) => log("alert", { ...a }) };
  const monitor = config.monitor ? monitorSink(config.monitor, { log: (r) => log("monitorSink", r) }) : null;
  const sink = monitor ? teeSink(logSink, monitor) : logSink;

  let stream: ((head: Head) => Promise<StreamRead>) | null = null;
  if (config.indexer) {
    const s = new IndexerStream(config.indexer.url, settings.chainId, readStreamKey(config.indexer.keyFile));
    let first = true;
    stream = async (head) => {
      const r = await s.poll(first ? Number.MAX_SAFE_INTEGER : PAGES_PER_PASS, head.number);
      first = r.kind !== "ok" || !r.caughtUp ? first : false;
      return { ok: r.kind === "ok", ...(r.kind === "failed" ? { error: r.error } : r.kind === "reorg" ? { error: "reorg" } : {}), accounts: accountsFromRecords(r.records), liquidated: liquidationsFromRecords(r.records) };
    };
  }
  // Shares the bots' wallet: its transactions go out after the bots' in the same pass, one at a time.
  const supplySync = config.supplySync === "off" ? null : new SupplySync(chain, signer.address, integrations, config.supplySync);
  const runner = new Runner(settings.chainId, instances, sink, state, stream, (b) => monitor?.heartbeat(b), log, inventory, supplySync);

  const counters = { passes: 0, liquidations: 0, failures: 0, lastBlock: 0n, supplySyncs: 0, supplySyncFailures: 0 };
  if (config.metricsPort !== null) {
    createServer((req, res) => {
      if (req.url !== "/metrics") return void res.writeHead(404).end();
      res.writeHead(200, { "content-type": "text/plain; version=0.0.4" }).end(
        [
          `keeper_passes_total ${counters.passes}`,
          `keeper_liquidations_sent_total ${counters.liquidations}`,
          `keeper_liquidation_failures_total ${counters.failures}`,
          `keeper_last_block ${counters.lastBlock}`,
          `keeper_halted ${state.halted ? 1 : 0}`,
          `keeper_supply_syncs_confirmed_total ${counters.supplySyncs}`,
          `keeper_supply_sync_failures_total ${counters.supplySyncFailures}`,
          `keeper_supply_sync_queued ${supplySync?.queued ?? 0}`,
        ].join("\n") + "\n",
      );
    }).listen(config.metricsPort);
  }

  const client = batchedClient(settings.rpcUrl, settings.chainId);
  const mirror = config.feedMirror ? await feedMirrorOf(config.feedMirror, createPublicClient({ transport: http(settings.rpcUrl) }) as PublicClient, settings.rpcUrl, settings.chainId) : null;
  const sourceUrl = config.feedMirror?.sourceRpcUrl ?? "";
  const redactSource = (m: string) => (sourceUrl.length >= 8 ? m.split(sourceUrl).join("<source RPC>") : m);
  // A pass that failed, or left a feed failed or stale, raises an alert: the prices the bots read may be behind.
  const stepMirror = (m: FeedMirror) =>
    void m.step().then(
      (out) => {
        const bad = mirrorAlerts(out);
        if (bad.length > 0) log("ALERT: feed mirror", { feeds: bad });
      },
      (e) => log("ALERT: feed mirror failed", { message: redactSource(e instanceof Error ? e.message : String(e)) }),
    );
  log("started", { signer: signer.address, chainId: settings.chainId, integrations: instances.map((i) => i.integrationId), stream: config.indexer !== null, monitor: config.monitor?.instance ?? null, health: config.health !== null, uptimeHeartbeat: uptime !== null, cow: settings.cow?.apiUrl ?? null, supplySync: config.supplySync });
  for (;;) {
    try {
      const block = await client.getBlock();
      // One pass a minute by default (LIQUIDATION_BOT_POLL_MS): a Sepolia price moves only when the feed mirror sends
      // a report (every 5 minutes at most), so a pass every block re-read the same health factors.
      // Nothing on chain moved since the last pass: a pass would re-read every account for the same answer (polling every 4 s on a 12 s chain spent most of the RPC plan). The mirror still gets its turn.
      if (counters.passes > 0 && block.number === counters.lastBlock) {
        if (mirror) stepMirror(mirror);
        await sleep(settings.pollMs);
        continue;
      }
      const report = await runner.pass({ number: block.number, timestamp: Number(block.timestamp) });
      counters.passes++;
      counters.lastBlock = block.number;
      // Not awaited: a slow or failing report never holds up the next pass.
      if (health && healthBook) void health.post(settings.chainId, block.number, healthBook.take());
      // Not awaited either: at most one beat a minute, and only after a pass that completed.
      if (uptime) void uptime.beat();
      // Not awaited either: the feed mirror runs at most once a minute and logs its own failures.
      if (mirror) stepMirror(mirror);
      for (const o of report.outcomes) {
        if ((o as { hash?: string }).hash) counters.liquidations++;
        if (o.decision.kind === "error") counters.failures++;
        log("outcome", { integrationId: o.integrationId, account: o.account, marketId: o.marketId, kind: o.decision.kind, hash: (o as { hash?: string }).hash ?? null });
      }
      for (const e of report.supplySync) {
        if (e.kind === "synced") counters.supplySyncs++;
        if (e.kind === "failed") counters.supplySyncFailures++;
      }
    } catch (e) {
      log("pass failed", { message: e instanceof Error ? e.message : String(e) });
    }
    await sleep(settings.pollMs);
  }
}

/**
 * The feed mirror: the four oracles decrypted from their keystores (in memory only), reports sent by oracle 0 with a
 * real transaction's gas (the aggregator books its reimbursement from `uint32(gasleft())`) and awaited until mined.
 */
async function feedMirrorOf(c: MirrorConfig, chain: PublicClient, rpcUrl: string, chainId: number): Promise<FeedMirror> {
  const password = readFileSync(c.ocrPasswordFile, "utf8").replace(/\r?\n$/, "");
  const accounts = await Promise.all(c.ocrKeystores.map(async (f) => privateKeyToAccount(await decryptKeystore(readFileSync(f, "utf8"), password))));
  const wallet = createWalletClient({ account: accounts[0]!, transport: http(rpcUrl) });
  // Plain clients, never Multicall3: an OCR2 aggregator answers latestRoundData only to an allowed caller and reverts
  // "No access" for the Multicall3 contract (17:41 UTC 15 Dec, after batching went live).
  // The free node first: the operator's endpoint is paid per call, and answers only what the free one does not.
  const source = createPublicClient({ transport: fallback([http(FREE_SOURCE_RPC_URL, { retryCount: 1 }), http(c.sourceRpcUrl, { retryCount: 1 })], { retryCount: 0 }) }) as PublicClient;
  log("feed mirror", { feeds: c.feeds.length, transmitter: accounts[0]!.address, deviationBps: c.deviationBps, heartbeatSeconds: c.heartbeatSeconds });
  // The source RPC is the operator's endpoint (an API key in its path): never in a log line.
  const redact = (m: string) => (c.sourceRpcUrl.length >= 8 ? m.split(c.sourceRpcUrl).join("<source RPC>") : m);
  // The `feed` sources (Chainlink's own feeds on this chain) in one Multicall3 call a pass, not one call each.
  const mc = multicallBatch(chainId);
  const feeds = mc.batch
    ? (createPublicClient({ chain: defineChain({ id: chainId, name: `chain-${chainId}`, nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [rpcUrl] } }, contracts: mc.contracts }), transport: http(rpcUrl), batch: mc.batch }) as PublicClient)
    : undefined;
  return new FeedMirror(c, {
    redact,
    chain,
    source,
    ...(feeds ? { feeds } : {}),
    signers: accounts.map((a) => (hash: `0x${string}`) => a.sign({ hash })),
    send: async (aggregator, args) => {
      const hash = await wallet.writeContract({ chain: null, address: aggregator, abi: OCR2_ABI, functionName: "transmit", args, gas: 1_000_000n });
      const r = await chain.waitForTransactionReceipt({ hash });
      if (r.status !== "success") throw new Error(`transmit ${hash} reverted`);
      return hash;
    },
    log,
  });
}

main().catch((e) => {
  log("fatal", { message: e instanceof Error ? e.message : String(e) });
  process.exit(1);
});
