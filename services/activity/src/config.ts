// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The activity tool's configuration (.env.example lists every name) and command line. Secrets are read from files,
// never from the environment: each wallet and the test-network funder are encrypted Foundry keystores with a password
// file, and a variable named like a private key, mnemonic, seed phrase or password is refused.

import { intEnv, optionalEnv, requireEnv } from "@avana/services-common/env";
import { parseEther } from "viem";

export type Command = "seed" | "run";

/** What each round may do; the seed's first round does all of them on every market. */
export const KINDS = ["lend", "borrow", "loop", "swap", "umbrella"] as const;
export type Kind = (typeof KINDS)[number];

export interface Config {
  readonly command: Command;
  readonly rpcUrl: string;
  readonly manifestPath: string;
  /** Umbrella stake tokens (comma-separated in ACTIVITY_UMBRELLA_STAKE_TOKENS), else read from umbrella.json beside the manifest. */
  readonly umbrellaStakeTokens: readonly string[] | null;
  /** Explicit --testnet: required on a test network, refused on Anvil. */
  readonly testnet: boolean;
  /** Wallet keystores; on Anvil none means fixed impersonated wallets. */
  readonly walletKeystores: readonly string[];
  readonly walletPasswordFile: string | null;
  readonly funder: { readonly keystore: string; readonly passwordFile: string } | null;
  /** Most ether the funder sends in one process, in wei. */
  readonly funderBudgetWei: bigint;
  /** Most token value the funder sends in one process, in whole US dollars. */
  readonly funderTokenBudgetUsd: number;
  /** A wallet below this is topped up (when a funder can) or left out of the round. */
  readonly walletMinWei: bigint;
  readonly walletTargetWei: bigint;
  /** Size of one action, in whole US dollars. */
  readonly usd: number;
  readonly kinds: readonly Kind[];
  readonly rounds: number;
  readonly historyDays: number;
  readonly roundsPerDay: number;
  readonly intervalMinutes: number;
  readonly actionsPerTick: number;
  readonly dailyGasBudgetWei: bigint;
  readonly haltStatePath: string | null;
  readonly haltedByEnv: boolean;
  readonly metricsPort: number | null;
}

type Env = NodeJS.ProcessEnv;

const SECRET_NAME = /(PRIVATE_?KEY|MNEMONIC|SEED_?PHRASE|PASSWORD)$/;

/** Refuses an ACTIVITY_ variable named like a secret: secrets come from files. */
export function refuseSecretNames(env: Env): void {
  const bad = Object.keys(env).filter((n) => n.startsWith("ACTIVITY_") && SECRET_NAME.test(n));
  if (bad.length) throw new Error(`refusing ${bad.join(", ")}: give keys as keystores and passwords as files (*_KEYSTORE, *_PASSWORD_FILE)`);
}

function flag(argv: readonly string[], name: string): boolean {
  return argv.includes(`--${name}`);
}

function value(argv: readonly string[], name: string): string | undefined {
  const i = argv.indexOf(`--${name}`);
  if (i === -1) return undefined;
  const v = argv[i + 1];
  if (v === undefined || v.startsWith("--")) throw new Error(`--${name} needs a value`);
  return v;
}

function num(raw: string | undefined, fallback: number, name: string): number {
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${name} ${raw} is not a non-negative number`);
  return n;
}

const list = (raw: string | undefined) => (raw ?? "").split(",").map((s) => s.trim()).filter(Boolean);

export function loadConfig(argv: readonly string[], env: Env): Config {
  refuseSecretNames(env);
  const command = argv[0];
  if (command !== "seed" && command !== "run") throw new Error("usage: activity seed|run [--testnet] [options]");
  const kinds = list(value(argv, "only") ?? optionalEnv(env, "ACTIVITY_KINDS"));
  for (const k of kinds) if (!(KINDS as readonly string[]).includes(k)) throw new Error(`--only ${k}: one of ${KINDS.join(", ")}`);
  const keystore = optionalEnv(env, "ACTIVITY_FUNDER_KEYSTORE");
  const funderPassword = optionalEnv(env, "ACTIVITY_FUNDER_PASSWORD_FILE");
  if ((keystore === undefined) !== (funderPassword === undefined)) throw new Error("set ACTIVITY_FUNDER_KEYSTORE and ACTIVITY_FUNDER_PASSWORD_FILE together");
  const walletKeystores = list(optionalEnv(env, "ACTIVITY_WALLET_KEYSTORES"));
  const walletPasswordFile = optionalEnv(env, "ACTIVITY_WALLET_PASSWORD_FILE") ?? null;
  if (walletKeystores.length && !walletPasswordFile) throw new Error("ACTIVITY_WALLET_KEYSTORES needs ACTIVITY_WALLET_PASSWORD_FILE");
  const umbrella = optionalEnv(env, "ACTIVITY_UMBRELLA_STAKE_TOKENS");
  const halted = optionalEnv(env, "ACTIVITY_HALTED");
  return {
    command,
    rpcUrl: requireEnv(env, "ACTIVITY_RPC_URL"),
    manifestPath: value(argv, "manifest") ?? requireEnv(env, "AVANA_MANIFEST"),
    umbrellaStakeTokens: umbrella ? list(umbrella) : null,
    testnet: flag(argv, "testnet"),
    walletKeystores,
    walletPasswordFile,
    funder: keystore && funderPassword ? { keystore, passwordFile: funderPassword } : null,
    funderBudgetWei: parseEther(optionalEnv(env, "ACTIVITY_FUNDER_BUDGET_ETH") ?? "0.05"),
    funderTokenBudgetUsd: num(optionalEnv(env, "ACTIVITY_FUNDER_TOKEN_BUDGET_USD"), 2_000, "ACTIVITY_FUNDER_TOKEN_BUDGET_USD"),
    walletMinWei: parseEther(optionalEnv(env, "ACTIVITY_WALLET_MIN_ETH") ?? "0.005"),
    walletTargetWei: parseEther(optionalEnv(env, "ACTIVITY_WALLET_TARGET_ETH") ?? "0.02"),
    usd: num(value(argv, "usd") ?? optionalEnv(env, "ACTIVITY_USD"), 100, "--usd"),
    kinds: kinds.length ? (kinds as Kind[]) : [...KINDS],
    rounds: num(value(argv, "rounds"), 1, "--rounds"),
    historyDays: num(value(argv, "history-days"), 0, "--history-days"),
    roundsPerDay: num(value(argv, "rounds-per-day"), 4, "--rounds-per-day"),
    intervalMinutes: num(optionalEnv(env, "ACTIVITY_INTERVAL_MINUTES"), 15, "ACTIVITY_INTERVAL_MINUTES"),
    actionsPerTick: num(optionalEnv(env, "ACTIVITY_ACTIONS_PER_TICK"), 4, "ACTIVITY_ACTIONS_PER_TICK"),
    dailyGasBudgetWei: parseEther(optionalEnv(env, "ACTIVITY_DAILY_GAS_BUDGET_ETH") ?? "0.02"),
    haltStatePath: optionalEnv(env, "ACTIVITY_HALT_STATE_PATH") ?? null,
    haltedByEnv: halted !== undefined && halted !== "false" && halted !== "0",
    metricsPort: optionalEnv(env, "ACTIVITY_METRICS_PORT") ? intEnv(env, "ACTIVITY_METRICS_PORT") : null,
  };
}
