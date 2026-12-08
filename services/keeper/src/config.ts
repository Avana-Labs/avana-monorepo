// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The bot runner's configuration (.env.example lists every name). The LiquidationBot's own settings are its
// LIQUIDATION_BOT_* names (packages/liquidator/README.md); the runner adds the release manifest the bots' contracts come from,
// the indexer's bot stream, the monitoring service, the kill switch, the metrics port, the supply sync, the health
// reports to Convex (healthSink.ts) and the uptime heartbeat (uptimeHeartbeat.ts), under KEEPER_* names. Secrets are read
// from files, never from the environment: the signer is an encrypted Foundry keystore with its password file, the stream
// key, the monitor token, the health secret and the heartbeat URL are files too.

import { readFileSync } from "node:fs";
import { ABI_HASH } from "@avana/protocol/abis";
import { type ServiceManifest, intEnv, loadManifest, optionalEnv, requireEnv } from "@avana/services-common";
import { type Settings, loadSettings } from "@avana/liquidator/bot";
import type { Address } from "viem";
import type { SupplySyncMode } from "./supplySync.ts";
import { CHAINLINK_RUN_FEED_CHAIN_IDS, MIRROR_DEFAULTS, type MirrorConfig, ORACLES, loadMirrorFeeds } from "./feedMirror.ts";
import { parseHeartbeatUrl } from "./uptimeHeartbeat.ts";

export interface RunnerConfig {
  readonly manifest: ServiceManifest;
  readonly settings: Settings;
  /** The bot stream; null runs on the bots' own RPC discovery only. */
  readonly indexer: { readonly url: string; readonly keyFile: string } | null;
  readonly monitor: { readonly url: string; readonly instance: string; readonly token: string } | null;
  readonly haltStatePath: string;
  readonly killSwitch: { readonly port: number; readonly cert: string; readonly key: string; readonly clientCa: string } | null;
  readonly metricsPort: number | null;
  /** `KEEPER_SUPPLY_SYNC`: `on` (the default), `dry-run` or `off`. */
  readonly supplySync: SupplySyncMode;
  /** Convex's health report route and its shared secret; null sends no reports. */
  readonly health: { readonly url: string; readonly secret: string } | null;
  /** The feed mirror (feedMirror.ts), for a deployment that brings its own price feeds; null otherwise. */
  readonly feedMirror: MirrorConfig | null;
  /** The Better Stack heartbeat URL (uptimeHeartbeat.ts), never logged; null sends no beats. */
  readonly uptimeHeartbeatUrl: string | null;
}

const SUPPLY_SYNC_MODES: readonly SupplySyncMode[] = ["on", "dry-run", "off"];

type Env = Readonly<Record<string, string | undefined>>;

/** All of `names` or none of them; a partial set is refused. */
function together(env: Env, names: readonly string[]): boolean {
  const set = names.filter((n) => optionalEnv(env as NodeJS.ProcessEnv, n) !== undefined);
  if (set.length !== 0 && set.length !== names.length) throw new Error(`set ${names.join(", ")} together (missing: ${names.filter((n) => !set.includes(n)).join(", ")})`);
  return set.length === names.length;
}

export function loadRunnerConfig(env: Env, load: (path: string) => ServiceManifest = (p) => loadManifest(p, ABI_HASH), readText: (path: string) => string = (p) => readFileSync(p, "utf8")): RunnerConfig {
  const e = env as NodeJS.ProcessEnv;
  const settings = loadSettings(env);
  const manifest = load(requireEnv(e, "AVANA_MANIFEST"));
  if (manifest.chainId !== settings.chainId) throw new Error(`AVANA_MANIFEST is chain ${manifest.chainId}, LIQUIDATION_BOT_CHAIN_ID is ${settings.chainId}`);
  if (manifest.avana.integrations.length === 0) throw new Error("the manifest lists no integration: nothing to liquidate");
  const indexer = together(env, ["KEEPER_INDEXER_URL", "KEEPER_INDEXER_KEY_FILE"]) ? { url: requireEnv(e, "KEEPER_INDEXER_URL"), keyFile: requireEnv(e, "KEEPER_INDEXER_KEY_FILE") } : null;
  const monitor = together(env, ["KEEPER_MONITOR_URL", "KEEPER_MONITOR_INSTANCE", "KEEPER_MONITOR_TOKEN_FILE"])
    ? { url: requireEnv(e, "KEEPER_MONITOR_URL"), instance: requireEnv(e, "KEEPER_MONITOR_INSTANCE"), token: readText(requireEnv(e, "KEEPER_MONITOR_TOKEN_FILE")).trim() }
    : null;
  const killSwitch = together(env, ["KEEPER_KILL_SWITCH_PORT", "KEEPER_KILL_SWITCH_TLS_CERT", "KEEPER_KILL_SWITCH_TLS_KEY", "KEEPER_KILL_SWITCH_CLIENT_CA"])
    ? { port: intEnv(e, "KEEPER_KILL_SWITCH_PORT"), cert: requireEnv(e, "KEEPER_KILL_SWITCH_TLS_CERT"), key: requireEnv(e, "KEEPER_KILL_SWITCH_TLS_KEY"), clientCa: requireEnv(e, "KEEPER_KILL_SWITCH_CLIENT_CA") }
    : null;
  const supplySync = (optionalEnv(e, "KEEPER_SUPPLY_SYNC") ?? "on") as SupplySyncMode;
  if (!SUPPLY_SYNC_MODES.includes(supplySync)) throw new Error(`KEEPER_SUPPLY_SYNC must be one of ${SUPPLY_SYNC_MODES.join(", ")}`);
  const health = together(env, ["KEEPER_HEALTH_URL", "KEEPER_HEALTH_SECRET_FILE"])
    ? { url: requireEnv(e, "KEEPER_HEALTH_URL"), secret: readText(requireEnv(e, "KEEPER_HEALTH_SECRET_FILE")).trim() }
    : null;
  if (health && !health.secret) throw new Error("KEEPER_HEALTH_SECRET_FILE is empty");
  // The feed mirror of a deployment that brings its own feeds: our OCR2 feeds kept at real prices (feedMirror.ts). The
  // oracles' keystores and password are files; the mirror file names each feed and its source. The Aave oracle prices
  // are read on Ethereum over PRICE_SOURCE_RPC_URL (the operator's Ethereum RPC, the price source of every mirrored feed), which
  // is never logged (main.ts redacts it from every mirror line).
  const feedMirror = together(env, ["KEEPER_FEED_MIRROR_FILE", "KEEPER_OCR_KEYSTORES", "KEEPER_OCR_PASSWORD_FILE"])
    ? {
        feeds: loadMirrorFeeds(requireEnv(e, "KEEPER_FEED_MIRROR_FILE"), readText),
        sourceRpcUrl: requireEnv(e, "PRICE_SOURCE_RPC_URL"),
        ocrKeystores: requireEnv(e, "KEEPER_OCR_KEYSTORES").split(";").filter(Boolean),
        ocrPasswordFile: requireEnv(e, "KEEPER_OCR_PASSWORD_FILE"),
        deviationBps: optionalEnv(e, "KEEPER_MIRROR_DEVIATION_BPS") ? intEnv(e, "KEEPER_MIRROR_DEVIATION_BPS") : MIRROR_DEFAULTS.deviationBps,
        heartbeatSeconds: optionalEnv(e, "KEEPER_MIRROR_HEARTBEAT_SECONDS") ? intEnv(e, "KEEPER_MIRROR_HEARTBEAT_SECONDS") : MIRROR_DEFAULTS.heartbeatSeconds,
        intervalMs: MIRROR_DEFAULTS.intervalMs,
      }
    : null;
  if (feedMirror && feedMirror.ocrKeystores.length !== ORACLES) throw new Error(`KEEPER_OCR_KEYSTORES must name ${ORACLES} keystores (;-separated)`);
  if (feedMirror && CHAINLINK_RUN_FEED_CHAIN_IDS.has(settings.chainId)) throw new Error(`the feed mirror never writes prices on chain ${settings.chainId}: Chainlink runs its feeds`);
  const heartbeatFile = optionalEnv(e, "KEEPER_UPTIME_HEARTBEAT_URL_FILE");
  const uptimeHeartbeatUrl = heartbeatFile ? parseHeartbeatUrl(readText(heartbeatFile), "KEEPER_UPTIME_HEARTBEAT_URL_FILE") : null;
  return {
    manifest,
    settings,
    indexer,
    monitor,
    haltStatePath: requireEnv(e, "KEEPER_HALT_STATE_PATH"),
    killSwitch,
    metricsPort: optionalEnv(e, "KEEPER_METRICS_PORT") ? intEnv(e, "KEEPER_METRICS_PORT") : null,
    supplySync,
    health,
    feedMirror,
    uptimeHeartbeatUrl,
  };
}

/** Each integration's contracts for its LiquidationBot; a FlashLiquidator only when `operator` is its OPERATOR. */
export function integrationsOf(m: ServiceManifest, operator: Address): { integrationId: number; aaveAdapter: Address; liquidationModule: Address; flashLiquidator?: Address }[] {
  return m.avana.integrations.map((x) => {
    const flash = m.avana.flashLiquidators.find((f) => f.integrationId === x.integrationId && f.operator.toLowerCase() === operator.toLowerCase());
    return { integrationId: x.integrationId, aaveAdapter: x.aaveAdapter.address, liquidationModule: x.liquidationModule.address, ...(flash ? { flashLiquidator: flash.address } : {}) };
  });
}

/** The debt reserves of each CDP Spoke (lower-case address), from the manifest. */
export function spokeDebtReservesOf(m: ServiceManifest): Map<string, bigint[]> {
  const out = new Map<string, bigint[]>();
  for (const r of m.debtReserves) out.set(r.spoke.toLowerCase(), [...(out.get(r.spoke.toLowerCase()) ?? []), r.debtReserveId]);
  return out;
}
