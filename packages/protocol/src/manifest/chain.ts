// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Chain reads shared by the manifest producer and the verification: runtime code hashes, ERC-1967 slots, deployment
// blocks from Foundry broadcast files, logs read in block ranges a provider accepts.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { type AbiEvent, type Address, type GetLogsReturnType, type Hex, type PublicClient, getAddress, keccak256 } from "viem";

/** ERC-1967 implementation slot, `bytes32(uint256(keccak256("eip1967.proxy.implementation")) - 1)`. */
export const IMPLEMENTATION_SLOT = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc" as const;
/** ERC-1967 admin slot; Avana has no ProxyAdmin, so it must read zero on every Avana proxy (TEST-137). */
export const ADMIN_SLOT = "0xb53127684a568b3173ae13b9f8a6016e243e63b6e8ee1178d6a717850b5d6103" as const;

export async function codeHash(client: PublicClient, address: Address): Promise<Hex> {
  const code = await client.getCode({ address });
  if (!code || code === "0x") throw new Error(`no code at ${address}`);
  return keccak256(code);
}

export async function implementationOf(client: PublicClient, proxy: Address): Promise<Address | null> {
  const word = await client.getStorageAt({ address: proxy, slot: IMPLEMENTATION_SLOT });
  if (!word || BigInt(word) === 0n) return null;
  return getAddress(`0x${word.slice(-40)}`);
}

export async function adminOf(client: PublicClient, proxy: Address): Promise<bigint> {
  const word = await client.getStorageAt({ address: proxy, slot: ADMIN_SLOT });
  return word ? BigInt(word) : 0n;
}

/** Largest block range of one `eth_getLogs` call: providers cap it (QuickNode at 10,000 blocks). */
// MANIFEST_LOG_RANGE lowers it for a public RPC that caps the range (Tenderly's public Sepolia: 1,400 blocks).
export const LOG_RANGE = process.env.MANIFEST_LOG_RANGE ? BigInt(process.env.MANIFEST_LOG_RANGE) : 5_000n;

/**
 * `getLogs` over [fromBlock, toBlock] in consecutive inclusive ranges of at most `step` blocks, the results concatenated
 * in block order. An empty list when `fromBlock` is past `toBlock`.
 */
export async function getLogsChunked<const E extends readonly AbiEvent[]>(
  client: Pick<PublicClient, "getLogs">,
  params: { readonly address: Address | Address[]; readonly events: E; readonly fromBlock: bigint; readonly toBlock: bigint },
  step: bigint = LOG_RANGE,
): Promise<GetLogsReturnType<undefined, E, undefined, bigint, bigint>> {
  if (step <= 0n) throw new Error(`getLogs range ${step} is not positive`);
  const { address, events, fromBlock, toBlock } = params;
  const out: GetLogsReturnType<undefined, E, undefined, bigint, bigint> = [];
  for (let start = fromBlock; start <= toBlock; start += step) {
    const end = start + step - 1n < toBlock ? start + step - 1n : toBlock;
    out.push(...(await client.getLogs({ address, events, fromBlock: start, toBlock: end })));
  }
  return out;
}

/**
 * Deployment block of every contract a Foundry broadcast created on `chainId`, from each script's `run-latest.json`:
 * the transaction's `contractAddress` and every `additionalContracts` entry (contracts created inside the transaction,
 * which is how a CREATE3 deployment through the factory appears), mapped to its receipt's block.
 */
export function broadcastBlocks(contractsDir: string, chainId: number): Map<string, number> {
  const blocks = new Map<string, number>();
  // FOUNDRY_BROADCAST when the steps ran with a broadcast directory of their own (the local stack gives each chain one),
  // relative to contracts/ as Foundry reads it.
  const root = join(contractsDir, process.env.FOUNDRY_BROADCAST ?? "broadcast");
  if (!existsSync(root)) return blocks;
  // Every run of every script, not only run-latest.json: a script run in several steps (07 deploy then fund) or
  // rerun from a saved state keeps its earlier deployments in the timestamped run files.
  const files: string[] = [];
  for (const script of readdirSync(root)) {
    const dir = join(root, script, String(chainId));
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir)) if (/^run-.*\.json$/.test(f)) files.push(join(dir, f));
  }
  for (const file of files) {
    const run = JSON.parse(readFileSync(file, "utf8")) as {
      transactions: {
        hash: string;
        transactionType?: string;
        contractAddress?: string | null;
        additionalContracts?: { address: string }[];
      }[];
      receipts: { transactionHash: string; blockNumber: string }[];
    };
    const blockOf = new Map(run.receipts.map((r) => [r.transactionHash.toLowerCase(), Number(BigInt(r.blockNumber))]));
    for (const tx of run.transactions) {
      const b = blockOf.get(tx.hash?.toLowerCase() ?? "");
      if (b === undefined) continue;
      // `contractAddress` is the callee for a CALL, so only a CREATE or CREATE2 transaction names a new contract there.
      const top = tx.transactionType === "CREATE" || tx.transactionType === "CREATE2" ? [tx.contractAddress] : [];
      const created = [...top, ...(tx.additionalContracts ?? []).map((c) => c.address)];
      for (const a of created) {
        if (!a) continue;
        const k = a.toLowerCase();
        blocks.set(k, Math.min(blocks.get(k) ?? b, b));
      }
    }
  }
  return blocks;
}

/**
 * The start block of a Uniswap v4 PoolManager: its broadcast block when this deploy created it, else the deploy's
 * first broadcast block; undefined when no broadcast is recorded (the caller then searches for the first block with
 * code). The indexer scans the PoolManager from max(startBlock, the AccessManager's) (services/indexer sources.ts
 * `poolManagerOf`), so for a PoolManager that was there before the deploy (Sepolia's, mainnet's) any block at or before
 * the deploy's first scans the same, and this one needs no archive read.
 */
export function poolManagerStartBlock(blocks: ReadonlyMap<string, number>, address: string): number | undefined {
  const own = blocks.get(address.toLowerCase());
  if (own !== undefined) return own;
  let first: number | undefined;
  for (const b of blocks.values()) if (first === undefined || b < first) first = b;
  return first;
}

/** First block at which `address` has code, by binary search (used when no broadcast file names it). */
export async function firstBlockWithCode(client: PublicClient, address: Address): Promise<number> {
  let hi = await client.getBlockNumber();
  let lo = 0n;
  const has = async (b: bigint) => {
    const code = await client.getCode({ address, blockNumber: b });
    return Boolean(code && code !== "0x");
  };
  if (!(await has(hi))) throw new Error(`no code at ${address}`);
  while (lo < hi) {
    const mid = (lo + hi) / 2n;
    if (await has(mid)) hi = mid;
    else lo = mid + 1n;
  }
  return Number(lo);
}

/** Commit of the checkout at `repoRoot`, read from `.git` files (a worktree's `.git` file points at its git dir). */
export function readGitCommit(repoRoot: string): string {
  let gitDir = join(repoRoot, ".git");
  if (!existsSync(gitDir)) throw new Error(`no .git in ${repoRoot}`);
  if (statSync(gitDir).isFile()) {
    const pointer = readFileSync(gitDir, "utf8");
    if (pointer.startsWith("gitdir:")) gitDir = pointer.slice(7).trim();
  }
  const head = readFileSync(join(gitDir, "HEAD"), "utf8").trim();
  if (!head.startsWith("ref:")) return head;
  const ref = head.slice(4).trim();
  const candidates = [join(gitDir, ref)];
  const common = join(gitDir, "commondir");
  if (existsSync(common)) candidates.push(join(gitDir, readFileSync(common, "utf8").trim(), ref));
  for (const c of candidates) if (existsSync(c)) return readFileSync(c, "utf8").trim();
  const packedDirs = [gitDir, ...(existsSync(common) ? [join(gitDir, readFileSync(common, "utf8").trim())] : [])];
  for (const d of packedDirs) {
    const packed = join(d, "packed-refs");
    if (!existsSync(packed)) continue;
    const line = readFileSync(packed, "utf8").split("\n").find((l: string) => l.endsWith(` ${ref}`));
    if (line) return line.split(" ")[0]!;
  }
  throw new Error(`cannot resolve ${ref}`);
}
