// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Unset or blank, the deployment schedules no cron at all: a development deployment does not spend function calls and RPC requests on a schedule nobody reads.

export const CHAIN_IDS_ENV = "AVANA_CHAIN_IDS";

/** Seconds between current-value samples of each chain. */
export const SAMPLE_SECONDS = 300;
/** Seconds between export pulls of each chain. */
export const PULL_SECONDS = 180;

const BLOCK_SECONDS: Readonly<Record<number, number>> = { 1: 12, 8453: 2, 11155111: 12, 84532: 2, 31337: 12, 31338: 2 };

export interface ChainSchedule {
  readonly chainId: number;
  readonly sampleSeconds: number;
  readonly pullSeconds: number;
  readonly intentSeconds: number;
  readonly merklCron: string;
}

export function cronChainIds(env: Readonly<Record<string, string | undefined>>): number[] {
  const raw = env[CHAIN_IDS_ENV]?.trim();
  if (!raw) return [];
  const ids = raw.split(",").map((s) => s.trim()).filter((s) => s !== "");
  if (ids.length === 0) throw new Error(`${CHAIN_IDS_ENV} names no chain`);
  const out: number[] = [];
  for (const s of ids) {
    if (!/^\d+$/.test(s)) throw new Error(`${CHAIN_IDS_ENV}: "${s}" is not a chain ID`);
    const id = Number(s);
    if (BLOCK_SECONDS[id] === undefined) throw new Error(`${CHAIN_IDS_ENV}: chain ${id} is not one Convex serves (${Object.keys(BLOCK_SECONDS).join(", ")})`);
    if (out.includes(id)) throw new Error(`${CHAIN_IDS_ENV}: chain ${id} is listed twice`);
    out.push(id);
  }
  return out;
}

export function chainSchedule(chainId: number): ChainSchedule {
  const block = BLOCK_SECONDS[chainId];
  if (block === undefined) throw new Error(`no schedule for chain ${chainId}`);
  const slow = block >= 12;
  return { chainId, sampleSeconds: SAMPLE_SECONDS, pullSeconds: PULL_SECONDS, intentSeconds: 12, merklCron: slow ? "17 * * * *" : "47 * * * *" };
}

export function cronChains(env: Readonly<Record<string, string | undefined>>): ChainSchedule[] {
  return cronChainIds(env).map(chainSchedule);
}
