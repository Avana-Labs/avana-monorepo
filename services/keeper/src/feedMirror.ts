// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The feed mirror, for a deployment that brings its own price feeds: keeps our OCR2 feeds
// (script/deploy/lib/WorldFeeds.sol, deployed with the deployment's world) at a real price. Each mirrored feed names its
// source: Ethereum Aave V3's AaveOracle price of an Ethereum asset (the assets the chain has no Chainlink feed for), or a
// real feed on this chain (the alternate, standby and second feeds of an asset whose primary is the chain's own
// Chainlink feed). It never runs on a chain whose feeds Chainlink runs (CHAINLINK_RUN_FEED_CHAIN_IDS). A feed gets a new report when its answer is
// `deviationBps` or more away from the source, or older than `heartbeatSeconds`, as a Chainlink feed updates. A `feed`
// source's report carries that source's own time, and a source older than its heartbeat is not mirrored (a stale price
// would come out stamped fresh): the feed is reported "stale" and the runner raises an alert.
// Reports are built the way Chainlink's OCR2 aggregator decodes them (libocr contract2/OCR2Aggregator.sol, as
// contracts/script/e2e/scenarios/ocr2.ts builds them): f + 1 of the four oracles sign, oracle 0 sends `transmit`.
// The oracles are encrypted keystores with a password file (KEEPER_OCR_KEYSTORES, KEEPER_OCR_PASSWORD_FILE).

import { readFileSync } from "node:fs";
import { type Address, type Hex, type PublicClient, encodeAbiParameters, keccak256, parseAbi, parseSignature } from "viem";

/** Where a mirrored feed's price comes from. */
export type MirrorSource =
  | { readonly kind: "aaveOracle"; readonly oracle: Address; readonly asset: Address }
  | { readonly kind: "feed"; readonly address: Address };

export interface MirroredFeed {
  /** For logs: the token symbol and the feed's role (`USDT primary`). */
  readonly name: string;
  /** Our OCR2 aggregator (the feed's `<role>Aggregator` in world.json). */
  readonly aggregator: Address;
  readonly source: MirrorSource;
  /** A `feed` source older than this is not mirrored; SOURCE_MAX_AGE_SECONDS when absent. */
  readonly sourceMaxAgeSeconds?: number;
}

/** Chainlink's longest feed heartbeat (24 hours) and an hour: a `feed` source older than this has stopped. */
export const SOURCE_MAX_AGE_SECONDS = 90_000;

export interface MirrorConfig {
  readonly feeds: readonly MirroredFeed[];
  /** The chain the `aaveOracle` sources are read on (Ethereum). */
  readonly sourceRpcUrl: string;
  readonly ocrKeystores: readonly string[];
  readonly ocrPasswordFile: string;
  readonly deviationBps: number;
  readonly heartbeatSeconds: number;
  /** The least time between two mirror passes. */
  readonly intervalMs: number;
}

/** Ethereum's free public node (PublicNode), asked for the source prices before the operator's paid one. */
export const FREE_SOURCE_RPC_URL = "https://ethereum-rpc.publicnode.com";

/** The deviation and heartbeat of Chainlink's ETH / USD feed (0.5 % is GHO / USD's), and one pass every 5 minutes. */
export const MIRROR_DEFAULTS = { deviationBps: 50, heartbeatSeconds: 3_600, intervalMs: 300_000 } as const;

/**
 * Chains whose price feeds Chainlink's own oracle networks run (Ethereum 1, Base 8453): the deployment there reads
 * those feeds, so the mirror refuses to start and never writes a price.
 */
export const CHAINLINK_RUN_FEED_CHAIN_IDS: ReadonlySet<number> = new Set([1, 8453]);

const F = 1;
export const ORACLES = 4;

export const OCR2_ABI = parseAbi([
  "function latestConfigDigestAndEpoch() view returns (bool scanLogs, bytes32 configDigest, uint32 epoch)",
  "function transmit(bytes32[3] reportContext, bytes report, bytes32[] rs, bytes32[] ss, bytes32 rawVs)",
  "function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)",
]);
const AAVE_ORACLE_ABI = parseAbi(["function getAssetsPrices(address[] assets) view returns (uint256[])"]);

/** Why a feed gets a report now, or null when it is current. */
export function updateReason(
  current: { readonly answer: bigint; readonly updatedAt: bigint },
  source: bigint,
  nowSeconds: bigint,
  c: { readonly deviationBps: number; readonly heartbeatSeconds: number },
): string | null {
  if (source <= 0n) return null;
  if (current.answer <= 0n) return "no answer yet";
  // Measured against the feed's last answer, as Chainlink's deviation threshold is.
  const diff = current.answer > source ? current.answer - source : source - current.answer;
  if (diff * 10_000n >= BigInt(c.deviationBps) * current.answer) return `deviation ${(Number((diff * 1_000_000n) / current.answer) / 100).toFixed(2)} bps`;
  if (nowSeconds - current.updatedAt >= BigInt(c.heartbeatSeconds)) return `heartbeat (${nowSeconds - current.updatedAt} s old)`;
  return null;
}

/** One `transmit` call's arguments. */
export type TransmitArgs = readonly [readonly [Hex, Hex, Hex], Hex, Hex[], Hex[], Hex];

/** Signs a 32-byte hash; an oracle's key. */
export type HashSigner = (hash: Hex) => Promise<Hex>;

/**
 * The signed `transmit` arguments of one report whose three observations are `answer`, at `timestamp`, in the epoch
 * after the aggregator's `epoch`, under config `digest`; signed by the first f + 1 of `signers`.
 */
export async function reportArgs(digest: Hex, epoch: number, timestamp: number, answer: bigint, signers: readonly HashSigner[]): Promise<TransmitArgs> {
  if (signers.length < F + 1) throw new Error(`a report needs ${F + 1} signatures`);
  const report = encodeAbiParameters(
    [{ type: "uint32" }, { type: "bytes32" }, { type: "int192[]" }, { type: "int192" }],
    [timestamp, `0x000102${"00".repeat(29)}`, [answer, answer, answer], 0n],
  );
  const epochAndRound = (BigInt(epoch) + 1n) * 256n + 1n;
  const ctx = [digest, `0x${epochAndRound.toString(16).padStart(64, "0")}` as Hex, `0x${"00".repeat(32)}` as Hex] as const;
  const h = keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "bytes32[3]" }], [keccak256(report), ctx]));
  const rs: Hex[] = [];
  const ss: Hex[] = [];
  let rawVs = 0n;
  for (let i = 0; i <= F; i++) {
    const sig = parseSignature(await signers[i]!(h));
    rs.push(sig.r);
    ss.push(sig.s);
    rawVs |= BigInt(sig.yParity ?? Number(sig.v! - 27n)) << BigInt(248 - 8 * i);
  }
  return [ctx, report, rs, ss, `0x${rawVs.toString(16).padStart(64, "0")}`];
}

/** Reads the mirror file (ops writes it from world.json's mirror feeds). */
export function loadMirrorFeeds(path: string, readText: (p: string) => string = (p) => readFileSync(p, "utf8")): MirroredFeed[] {
  const feeds = JSON.parse(readText(path)) as MirroredFeed[];
  if (!Array.isArray(feeds) || feeds.length === 0) throw new Error(`${path} lists no feeds`);
  for (const f of feeds) {
    if (!/^0x[0-9a-fA-F]{40}$/.test(f.aggregator)) throw new Error(`${path}: ${f.name}: bad aggregator`);
    if (f.source?.kind !== "aaveOracle" && f.source?.kind !== "feed") throw new Error(`${path}: ${f.name}: unknown source`);
    if (f.sourceMaxAgeSeconds !== undefined && !(Number.isInteger(f.sourceMaxAgeSeconds) && f.sourceMaxAgeSeconds > 0)) throw new Error(`${path}: ${f.name}: bad sourceMaxAgeSeconds`);
  }
  return feeds;
}

export interface MirrorDeps {
  /** This chain (our aggregators, and the `feed` sources). */
  readonly chain: PublicClient;
  /** The `aaveOracle` sources' chain. */
  readonly source: PublicClient;
  /**
   * This chain for the `feed` sources only, batched into Multicall3 (Chainlink's feeds answer any caller; ours answer
   * only an allowed one, so they stay on `chain`). Without it the sources are read on `chain`.
   */
  readonly feeds?: PublicClient;
  readonly signers: readonly HashSigner[];
  /** Sends `transmit` from oracle 0; returns the transaction hash once mined successfully. */
  readonly send: (aggregator: Address, args: TransmitArgs) => Promise<Hex>;
  readonly log: (message: string, fields?: Record<string, unknown>) => void;
  /** Removes secrets (the source RPC URL) from an error message before it is logged or returned. */
  readonly redact?: (message: string) => string;
}

export interface MirrorOutcome {
  readonly name: string;
  readonly kind: "current" | "updated" | "failed" | "stale";
  readonly detail: string;
}

/** The feeds of a pass that need an alert: a failed report or read, or a stale source. */
export function mirrorAlerts(out: readonly MirrorOutcome[]): { name: string; kind: string; detail: string }[] {
  return out.filter((o) => o.kind === "failed" || o.kind === "stale").map((o) => ({ name: o.name, kind: o.kind, detail: o.detail.slice(0, 300) }));
}

type OraclePrices = ReadonlyMap<Address, Promise<ReadonlyMap<Address, bigint>>>;
type Read = { source: bigint; sourceAt?: bigint; answer: bigint; updatedAt: bigint };

/** The mirror: `step` runs a pass when `intervalMs` has passed since the last one, else does nothing. */
export class FeedMirror {
  #last = 0;
  #running = false;
  /**
   * Our aggregators' answers, as last read or as last sent. Only our oracles transmit to them, so after the first read
   * each answer changes only by our own mined report: a pass reads the sources alone, not 56 aggregators every 5 minutes.
   */
  readonly #known = new Map<Address, { answer: bigint; updatedAt: bigint }>();

  constructor(
    private readonly config: Pick<MirrorConfig, "feeds" | "deviationBps" | "heartbeatSeconds" | "intervalMs">,
    private readonly deps: MirrorDeps,
  ) {}

  async step(nowMs = Date.now()): Promise<MirrorOutcome[]> {
    if (this.#running || nowMs - this.#last < this.config.intervalMs) return [];
    this.#running = true;
    this.#last = nowMs;
    try {
      const block = await this.deps.chain.getBlock();
      // One call per source oracle for all its assets, and every feed's own reads at once.
      const prices = this.#oraclePrices();
      const reads = await Promise.all(this.config.feeds.map((f) => this.#read(f, prices).then((r) => ({ ok: true as const, ...r }), (error: unknown) => ({ ok: false as const, error }))));
      const out: MirrorOutcome[] = [];
      for (const [i, f] of this.config.feeds.entries()) out.push(await this.#one(f, block.timestamp, reads[i]!));
      return out;
    } finally {
      this.#running = false;
    }
  }

  /** The `aaveOracle` sources' prices, asked with one call per oracle. */
  #oraclePrices(): OraclePrices {
    const assets = new Map<Address, Address[]>();
    for (const { source: s } of this.config.feeds) if (s.kind === "aaveOracle") assets.set(s.oracle, [...(assets.get(s.oracle) ?? []), s.asset]);
    return new Map([...assets].map(([oracle, list]) => {
      const answers = this.deps.source.readContract({ address: oracle, abi: AAVE_ORACLE_ABI, functionName: "getAssetsPrices", args: [list] });
      return [oracle, answers.then((prices) => new Map(list.map((asset, i) => [asset, prices[i]!])))];
    }));
  }

  /** The source's price, with its own update time for a `feed` source (an AaveOracle price has none). */
  async #price(s: MirrorSource, prices: OraclePrices): Promise<{ source: bigint; sourceAt?: bigint }> {
    if (s.kind === "aaveOracle") return { source: (await prices.get(s.oracle)!).get(s.asset)! };
    const [, answer, , updatedAt] = await (this.deps.feeds ?? this.deps.chain).readContract({ address: s.address, abi: OCR2_ABI, functionName: "latestRoundData" });
    return { source: answer, sourceAt: updatedAt };
  }

  async #read(f: MirroredFeed, prices: OraclePrices): Promise<Read> {
    const [price, round] = await Promise.all([this.#price(f.source, prices), this.#round(f.aggregator)]);
    return { ...price, ...round };
  }

  async #round(aggregator: Address): Promise<{ answer: bigint; updatedAt: bigint }> {
    const known = this.#known.get(aggregator);
    if (known) return known;
    const [, answer, , updatedAt] = await this.deps.chain.readContract({ address: aggregator, abi: OCR2_ABI, functionName: "latestRoundData" });
    const round = { answer, updatedAt };
    this.#known.set(aggregator, round);
    return round;
  }

  async #one(f: MirroredFeed, now: bigint, read: ({ ok: true } & Read) | { ok: false; error: unknown }): Promise<MirrorOutcome> {
    try {
      if (!read.ok) throw read.error;
      const { source, sourceAt, answer, updatedAt } = read;
      const why = updateReason({ answer, updatedAt }, source, now, this.config);
      if (!why) return { name: f.name, kind: "current", detail: `${answer}` };
      if (sourceAt !== undefined && now - sourceAt > BigInt(f.sourceMaxAgeSeconds ?? SOURCE_MAX_AGE_SECONDS)) {
        const detail = `source last updated ${now - sourceAt} s ago; not mirrored (${why})`;
        this.deps.log("feed mirror skipped a stale source", { feed: f.name, detail });
        return { name: f.name, kind: "stale", detail };
      }
      const [, digest, epoch] = await this.deps.chain.readContract({ address: f.aggregator, abi: OCR2_ABI, functionName: "latestConfigDigestAndEpoch" });
      // The observation time is the source's own, never later than now (the aggregator stamps the block time itself).
      const observedAt = sourceAt !== undefined && sourceAt < now ? sourceAt : now;
      const args = await reportArgs(digest, epoch, Number(observedAt), source, this.deps.signers);
      // Forgotten first: a send that fails may still have been mined, so the next pass reads the aggregator again.
      this.#known.delete(f.aggregator);
      const hash = await this.deps.send(f.aggregator, args);
      this.#known.set(f.aggregator, { answer: source, updatedAt: now });
      this.deps.log("feed mirrored", { feed: f.name, from: answer.toString(), to: source.toString(), why, hash });
      return { name: f.name, kind: "updated", detail: `${answer} -> ${source} (${why})` };
    } catch (e) {
      const raw = e instanceof Error ? e.message : String(e);
      const message = this.deps.redact ? this.deps.redact(raw) : raw;
      this.deps.log("feed mirror failed", { feed: f.name, message });
      return { name: f.name, kind: "failed", detail: message };
    }
  }
}
