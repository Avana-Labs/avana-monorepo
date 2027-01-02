// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Builds one export page (EXPORT.md): records strictly after the cursor, up to the chain's finalized block and
// the indexer's own progress, closed at a block boundary, with the hash of every block it covers. A block with more
// records than the page limit is served in parts to a client that asks for them, so no block outgrows one page.

import { db, publicClients } from "ponder:api";
import schema from "ponder:schema";
import { and, asc, eq, gt, gte, lte, or } from "ponder";
import { keccak256, toBytes } from "viem";
import {
  EXPORT_MAX_RECORDS,
  EXPORT_SCHEMA_VERSION,
  type ExportBlock,
  type ExportCursor,
  type ExportPage,
  type ExportRecord,
  type HexString,
  canonicalJson,
  chainById,
} from "@avana/services-common";

type Row = typeof schema.eventLog.$inferSelect;

/** The chain's RPC client; a chain the indexer has no client for is refused rather than served from another. */
function clientFor(chainId: number) {
  const client = publicClients[chainById(chainId).key];
  if (!client) throw new Error(`chain ${chainId} is not indexed`);
  return client;
}

/**
 * Whether the indexer has handled a block at the chain head since it started: the Progress block source writes its
 * row from the first block after the start ("latest"), so a fresh or reindexing store has none while it backfills.
 * Until then the export answers 503 (the client's `ExportUnavailable`), not 204: "nothing new" would let Convex's pull
 * return quietly with an empty import.
 */
export async function headReached(chainId: number): Promise<boolean> {
  const [progress] = await db.select().from(schema.chainProgress).where(eq(schema.chainProgress.chainId, chainId));
  return progress !== undefined;
}

/** Highest block the export may serve: finalized on the chain and fully handled by the indexer. */
export async function servableThrough(chainId: number): Promise<{ through: bigint; finalized: bigint }> {
  const client = clientFor(chainId);
  const finalized = (await client.getBlock({ blockTag: "finalized" })).number;
  const [progress] = await db.select().from(schema.chainProgress).where(eq(schema.chainProgress.chainId, chainId));
  // The Progress row of block N may be written before N's logs are handled, so N itself is not served.
  const indexed = progress ? progress.blockNumber - 1n : -1n;
  return { through: finalized < indexed ? finalized : indexed, finalized };
}

/** Where a page starts: the block after a complete cursor, or the split block itself after its last served log. */
interface Start {
  readonly block: bigint;
  readonly afterLogIndex: number | null;
}

function startOf(after: ExportCursor | null): Start {
  if (!after) return { block: 0n, afterLogIndex: null };
  const block = BigInt(after.throughBlock);
  return after.throughLogIndex === undefined ? { block: block + 1n, afterLogIndex: null } : { block, afterLogIndex: after.throughLogIndex };
}

async function rowsIn(chainId: number, from: Start, toBlock: bigint, limit: number): Promise<Row[]> {
  const t = schema.eventLog;
  const lower =
    from.afterLogIndex === null
      ? gte(t.blockNumber, from.block)
      : or(gt(t.blockNumber, from.block), and(eq(t.blockNumber, from.block), gt(t.logIndex, from.afterLogIndex)));
  return db
    .select()
    .from(t)
    .where(and(eq(t.chainId, chainId), lower, lte(t.blockNumber, toBlock)))
    .orderBy(asc(t.blockNumber), asc(t.logIndex))
    .limit(limit);
}

/**
 * A full page drops its last block, which may be cut, unless that block is the whole page: then a client that reads
 * parts gets the page as it is, ending inside the block at its last log, and any other client gets the whole block.
 */
async function closeAtBlock(chainId: number, from: Start, rows: Row[], through: bigint, limit: number, split: boolean) {
  if (rows.length < limit) return { rows, toBlock: through, throughLogIndex: null };
  const last = rows[rows.length - 1]!;
  const complete = rows.filter((r) => r.blockNumber < last.blockNumber);
  if (complete.length > 0) return { rows: complete, toBlock: last.blockNumber - 1n, throughLogIndex: null };
  if (split) return { rows, toBlock: last.blockNumber, throughLogIndex: last.logIndex };
  return { rows: await rowsIn(chainId, from, last.blockNumber, Number.MAX_SAFE_INTEGER), toBlock: last.blockNumber, throughLogIndex: null };
}

export function toRecord(r: Row): ExportRecord {
  return {
    key: `${r.chainId}:${r.txHash}:${r.logIndex}`,
    kind: r.kind,
    blockNumber: r.blockNumber.toString(10),
    blockHash: r.blockHash,
    txHash: r.txHash,
    logIndex: r.logIndex,
    address: r.address,
    args: r.args as Record<string, unknown>,
  };
}

/**
 * Returns null when no block after the cursor is final and indexed yet (the endpoint answers 204). `split` is the
 * client's `split=1`: it continues a block across pages, so a block with more than `limit` records comes in parts.
 */
export async function buildExportPage(chainId: number, after: ExportCursor | null, limit = EXPORT_MAX_RECORDS, split = false): Promise<ExportPage | null> {
  const { through, finalized } = await servableThrough(chainId);
  const from = startOf(after);
  if (through < from.block) return null;
  const raw = await rowsIn(chainId, from, through, limit);
  const { rows, toBlock, throughLogIndex } = await closeAtBlock(chainId, from, raw, through, limit, split || after?.throughLogIndex !== undefined);
  const client = clientFor(chainId);
  const tip = await client.getBlock({ blockNumber: toBlock });
  const blocks = new Map<string, ExportBlock>();
  for (const r of rows) {
    blocks.set(r.blockNumber.toString(10), { number: r.blockNumber.toString(10), hash: r.blockHash, timestamp: r.blockTimestamp.toString(10) });
  }
  blocks.set(toBlock.toString(10), { number: toBlock.toString(10), hash: tip.hash as HexString, timestamp: tip.timestamp.toString(10) });
  const body = {
    schemaVersion: EXPORT_SCHEMA_VERSION,
    chainId,
    after,
    // A whole-block cursor keeps its one field, so a page that ends at a block boundary is the same bytes as before.
    next: throughLogIndex === null ? { throughBlock: toBlock.toString(10) } : { throughBlock: toBlock.toString(10), throughLogIndex },
    fromBlock: from.block.toString(10),
    toBlock: toBlock.toString(10),
    toBlockHash: tip.hash as HexString,
    blocks: [...blocks.values()],
    records: rows.map(toRecord),
    finalizedBlock: finalized.toString(10),
  };
  return { ...body, pageHash: keccak256(toBytes(canonicalJson(body))) };
}
