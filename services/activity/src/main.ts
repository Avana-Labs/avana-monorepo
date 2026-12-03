// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The activity tool. `seed` sends a burst of small real transactions across every market of a release manifest after a
// deploy (and, on Anvil only, with --history-days, light rounds with the chain clock moved forward between them);
// `run` keeps the same wallets doing small randomised transactions every ACTIVITY_INTERVAL_MINUTES, stopped by the halt
// file or ACTIVITY_HALTED, within a daily gas budget, with metrics like the bot runner's. Every record the app shows
// afterwards comes from these transactions, indexed like any other.
//
//   ACTIVITY_RPC_URL=http://127.0.0.1:8545 AVANA_MANIFEST=contracts/deployments-local/anvil/manifest.json npx tsx src/main.ts seed --history-days 3
//   ACTIVITY_RPC_URL=... AVANA_MANIFEST=... ACTIVITY_WALLET_KEYSTORES=... ACTIVITY_WALLET_PASSWORD_FILE=... npx tsx src/main.ts run --testnet

import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { type Address, createPublicClient, formatEther, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { decryptKeystore } from "@avana/services-common/keystore";
import { Actions } from "./actions.ts";
import { type Actor, Chain } from "./chain.ts";
import { type Config, loadConfig } from "./config.ts";
import { loadDeployment } from "./deployment.ts";
import { Funding } from "./funding.ts";
import { burst, lightRound } from "./rounds.ts";
import { DailyGasBudget, assertClockMayMove, chainMode, historySchedule } from "./safety.ts";

const log = (message: string, fields: Record<string, unknown> = {}) =>
  console.log(JSON.stringify({ t: new Date().toISOString(), type: "activity", message, ...fields }, (_, v) => (typeof v === "bigint" ? v.toString() : v)));

/** Anvil's impersonated activity wallets when no keystore is given: fresh addresses, none holding a deployment role. */
const ANVIL_WALLETS: readonly Address[] = [
  "0x1000000000000000000000000000000000007b01",
  "0x1000000000000000000000000000000000007b02",
  "0x1000000000000000000000000000000000007b03",
  "0x1000000000000000000000000000000000007b04",
];

async function keystoreActor(keystore: string, passwordFile: string): Promise<Actor> {
  const password = (await readFile(passwordFile, "utf8")).replace(/\r?\n$/, "");
  const account = privateKeyToAccount(await decryptKeystore(await readFile(keystore, "utf8"), password));
  return { address: account.address, account };
}

/** The halt flag: ACTIVITY_HALTED, or the halt file (`{"halted": true}`; an unreadable file counts as halted). */
function halted(cfg: Config): boolean {
  if (cfg.haltedByEnv) return true;
  if (!cfg.haltStatePath || !existsSync(cfg.haltStatePath)) return false;
  try {
    return (JSON.parse(readFileSync(cfg.haltStatePath, "utf8")) as { halted?: boolean }).halted !== false;
  } catch {
    return true;
  }
}

async function main(): Promise<void> {
  const cfg = loadConfig(process.argv.slice(2), process.env);
  const chainId = await createPublicClient({ transport: http(cfg.rpcUrl) }).getChainId();
  const mode = chainMode(chainId, { testnet: cfg.testnet });
  const chain = new Chain(cfg.rpcUrl, chainId);
  const clientVersion = await chain.rpc<string>("web3_clientVersion").catch(() => "unknown");
  if (cfg.historyDays > 0) {
    if (cfg.command !== "seed") throw new Error("--history-days is a seed option");
    assertClockMayMove(chainId, clientVersion);
  }

  let wallets: Actor[];
  if (cfg.walletKeystores.length) wallets = await Promise.all(cfg.walletKeystores.map((k) => keystoreActor(k, cfg.walletPasswordFile!)));
  else if (mode === "anvil") {
    wallets = ANVIL_WALLETS.map((address) => ({ address, account: null }));
    for (const w of wallets) await chain.rpc("anvil_impersonateAccount", [w.address]);
  } else throw new Error("a test network needs ACTIVITY_WALLET_KEYSTORES and ACTIVITY_WALLET_PASSWORD_FILE");
  const funder = cfg.funder ? await keystoreActor(cfg.funder.keystore, cfg.funder.passwordFile) : null;

  const d = await loadDeployment(chain, cfg.manifestPath, cfg.umbrellaStakeTokens);
  const funding = new Funding(chain, d, { mode, funder, budgetWei: cfg.funderBudgetWei, tokenBudgetUsd: cfg.funderTokenBudgetUsd, minWei: cfg.walletMinWei, targetWei: cfg.walletTargetWei }, log);
  const actions = new Actions(chain, d, funding, log);
  log("started", {
    command: cfg.command,
    chainId,
    mode,
    node: clientVersion,
    wallets: wallets.map((w) => w.address),
    funder: funder?.address ?? null,
    lendReserves: d.lendReserves.length,
    markets: d.markets.length,
    loopPools: d.loopPools.map((p) => p.name),
    stakeTokens: d.stakeTokens.length,
    unpriced: [...d.tokens.values()].filter((t) => t.usd8 === 0n).map((t) => t.symbol),
  });

  if (cfg.command === "seed") await seed(cfg, chain, actions, wallets);
  else await run(cfg, chain, actions, wallets, funding);
}

async function seed(cfg: Config, chain: Chain, a: Actions, wallets: readonly Actor[]): Promise<void> {
  const opts = { kinds: cfg.kinds, usd: cfg.usd, actions: 4 };
  const schedule = cfg.historyDays > 0 ? historySchedule(cfg.historyDays, cfg.roundsPerDay) : { rounds: Math.max(0, cfg.rounds - 1), stepSeconds: 0 };
  const first = await chain.client.getBlockNumber();
  await burst(a, wallets, opts);
  for (let r = 1; r <= schedule.rounds; r++) {
    if (schedule.stepSeconds > 0) {
      await chain.rpc("evm_increaseTime", [schedule.stepSeconds]);
      await chain.rpc("evm_mine", []);
    }
    await lightRound(a, wallets, r, opts);
    log("round", { round: r, of: schedule.rounds, chainTime: new Date(Number(await chain.now()) * 1000).toISOString(), done: a.done, failed: a.failed });
  }
  const last = await chain.client.getBlockNumber();
  const byLabel: Record<string, number> = {};
  for (const r of chain.records) byLabel[r.label] = (byLabel[r.label] ?? 0) + 1;
  log("seed done", {
    blocks: `${first + 1n}-${last}`,
    transactions: chain.records.length,
    actionsOk: a.done,
    actionsFailed: a.failed,
    gasEth: formatEther(chain.records.reduce((s, r) => s + r.costWei, 0n)),
    byLabel,
    failures: chain.failures,
  });
  if (a.done === 0) process.exitCode = 1;
}

async function run(cfg: Config, chain: Chain, a: Actions, wallets: readonly Actor[], funding: Funding): Promise<void> {
  const budget = new DailyGasBudget(cfg.dailyGasBudgetWei);
  chain.onCost = (wei) => budget.record(wei);
  const counters = { ticks: 0, skipped: 0, lastBlock: 0n };
  let isHalted = halted(cfg);
  a.gate = () => (halted(cfg) ? "halted" : budget.hasRoom() ? null : "daily gas budget spent");
  if (cfg.metricsPort !== null) {
    createServer((req, res) => {
      if (req.url !== "/metrics") return void res.writeHead(404).end();
      res.writeHead(200, { "content-type": "text/plain; version=0.0.4" }).end(
        [
          `activity_ticks_total ${counters.ticks}`,
          `activity_ticks_skipped_total ${counters.skipped}`,
          `activity_actions_total ${a.done}`,
          `activity_action_failures_total ${a.failed}`,
          `activity_transactions_total ${chain.records.length}`,
          `activity_gas_spent_today_wei ${budget.spentToday()}`,
          `activity_gas_budget_wei ${budget.limitWei}`,
          `activity_funder_spent_wei ${funding.funderSpentWei}`,
          `activity_last_block ${counters.lastBlock}`,
          `activity_halted ${isHalted ? 1 : 0}`,
        ].join("\n") + "\n",
      );
    }).listen(cfg.metricsPort);
  }
  for (let round = 1; ; round++) {
    try {
      isHalted = halted(cfg);
      counters.lastBlock = await chain.client.getBlockNumber();
      if (isHalted) {
        counters.skipped++;
        log("halted: nothing sent");
      } else if (!budget.hasRoom()) {
        counters.skipped++;
        log("daily gas budget spent: nothing sent until the next UTC day", { spentWei: budget.spentToday(), limitWei: budget.limitWei });
      } else {
        const ready: Actor[] = [];
        for (const w of wallets) if (await funding.gas(w.address)) ready.push(w);
        if (ready.length === 0) {
          counters.skipped++;
          log("every wallet is low on gas: nothing sent");
        } else {
          await lightRound(a, ready, round, { kinds: cfg.kinds, usd: cfg.usd, actions: cfg.actionsPerTick });
          counters.ticks++;
          log("tick", { round, wallets: ready.length, actionsOk: a.done, actionsFailed: a.failed, gasTodayEth: formatEther(budget.spentToday()) });
        }
      }
    } catch (e) {
      log("tick failed", { message: e instanceof Error ? e.message : String(e) });
    }
    await sleep(cfg.intervalMinutes * 60_000);
  }
}

main().catch((e) => {
  log("fatal", { message: e instanceof Error ? e.message : String(e) });
  process.exit(1);
});
