// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The hourly sampler's snapshot read (handlers/series.ts). The manifest lists every market and debt reserve of the
// release, and the series start at the first Lend Spoke, while the release is still being deployed: a sample can fall
// at a block where a CDP Spoke is live but some of its markets' vault tokens, LPOracles or reserves do not exist yet.
// The snapshot reads every market of a live Spoke in one all-or-nothing call, so such a block failed the handler, and
// the indexer stopped there on every restart (Sepolia, 3 Dec 2026: `decimals` of market 1's LPOracle, which had no code
// yet at the sample block). A sample reads what exists at its block: when the full read fails on a reverted call, the
// markets and debt reserves whose own reads fail at that block are left out of that sample, with a warning, and the
// read runs once more. A block where everything exists reads exactly as before, with no extra call; any other failure
// still stops the handler.

import {
  type ChainDeployment,
  type ChainSnapshot,
  type ContractCall,
  type ViewClient,
  erc20ViewsAbi,
  lpOracleViewsAbi,
  readChainSnapshot,
  riskModuleViewsAbi,
  some,
  spokeViewsAbi,
} from "@avana/services-common/views";

type Market = ChainDeployment["markets"][number];
type DebtReserve = ChainDeployment["debtReserves"][number];

const lower = (a: string) => a.toLowerCase() as `0x${string}`;
const spokeCall = (spoke: string, functionName: string, args: readonly unknown[]): ContractCall => ({ address: lower(spoke), abi: spokeViewsAbi, functionName, args });

/** The reads of one market the snapshot makes in one call (snapshot.ts, step 6), each of which fails until the
 *  market's contracts and reserve exist. */
function marketReads(m: Market): ContractCall[] {
  return [
    { address: lower(m.riskModule), abi: riskModuleViewsAbi, functionName: "getMarket", args: [m.marketId] },
    { address: lower(m.lpOracle), abi: lpOracleViewsAbi, functionName: "decimals", args: [] },
    spokeCall(m.spoke, "getReserve", [m.reserveId]),
    spokeCall(m.spoke, "getReserveConfig", [m.reserveId]),
    { address: lower(m.vaultToken), abi: erc20ViewsAbi, functionName: "symbol", args: [] },
    ...m.tokens.map((t): ContractCall => ({ address: lower(t), abi: erc20ViewsAbi, functionName: "decimals", args: [] })),
  ];
}

/** The reads of one CDP debt reserve the snapshot makes (snapshot.ts, step 2), which fail until its Spoke lists it. */
function reserveReads(r: DebtReserve): ContractCall[] {
  return [spokeCall(r.spoke, "getReserve", [r.reserveId]), spokeCall(r.spoke, "getReserveConfig", [r.reserveId])];
}

export interface LiveDeployment {
  readonly dep: ChainDeployment;
  readonly skippedMarkets: readonly Market[];
  readonly skippedReserves: readonly DebtReserve[];
}

/** The deployment as it stands at the client's block: the markets and debt reserves whose own reads all answer. */
export async function liveDeployment(client: ViewClient, dep: ChainDeployment): Promise<LiveDeployment> {
  const groups = [...dep.markets.map(marketReads), ...dep.debtReserves.map(reserveReads)];
  const results = await some(client, groups.flat());
  let next = 0;
  const readable = groups.map((g) => {
    const ok = g.every((_, j) => results[next + j] !== null);
    next += g.length;
    return ok;
  });
  const marketOk = (i: number) => readable[i]!;
  const reserveOk = (i: number) => readable[dep.markets.length + i]!;
  return {
    dep: { ...dep, markets: dep.markets.filter((_, i) => marketOk(i)), debtReserves: dep.debtReserves.filter((_, i) => reserveOk(i)) },
    skippedMarkets: dep.markets.filter((_, i) => !marketOk(i)),
    skippedReserves: dep.debtReserves.filter((_, i) => !reserveOk(i)),
  };
}

const SHOWN = 8;
const list = (ids: readonly string[]) => (ids.length > SHOWN ? `${ids.slice(0, SHOWN).join(", ")} and ${ids.length - SHOWN} more` : ids.join(", "));

/** The snapshot at the client's block, of what exists there (see the head of this file). */
export async function readSampleSnapshot(
  client: ViewClient,
  dep: ChainDeployment,
  at: { blockNumber: bigint; timestamp: number },
  warn: (message: string) => void = (message) => console.warn(message),
): Promise<ChainSnapshot> {
  try {
    return await readChainSnapshot(client, dep, at);
  } catch (error) {
    if (!(error instanceof Error) || !error.message.includes(" reverted: ")) throw error;
    const live = await liveDeployment(client, dep);
    if (live.skippedMarkets.length === 0 && live.skippedReserves.length === 0) throw error;
    const markets = live.skippedMarkets.map((m) => `${m.integrationId}:${m.marketId}`);
    const reserves = live.skippedReserves.map((r) => `${lower(r.spoke)}:${r.reserveId}`);
    warn(
      `series sample at block ${at.blockNumber}: ${markets.length} market(s) and ${reserves.length} debt reserve(s) cannot be read at this block ` +
        `(not deployed or listed yet), left out of this sample${markets.length ? `; markets ${list(markets)}` : ""}${reserves.length ? `; debt reserves ${list(reserves)}` : ""}`,
    );
    return readChainSnapshot(client, live.dep, at);
  }
}
