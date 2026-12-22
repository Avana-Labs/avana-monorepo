// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The hourly sampler's reads as Multicall3 calls (handlers/series.ts). viem splits one multicall into `eth_call`s of
// 1,024 bytes of calldata by default: 15 account reads each, so 20,000 accounts with one debt each were 2,667
// requests an hour, each billed by the RPC plan. At 8,192 bytes (what Convex's snapshot reader sends,
// services/convex/convex/lib/rpc.ts) the same reads are 334 requests (test/sampleViews.test.ts), and one `aggregate3`
// of view calls stays well inside a node's gas limit for a call.

import { MULTICALL3_ADDRESS } from "@avana/services-common";
import type { CallResult, ContractCall, ViewClient } from "@avana/services-common/views";

/** Calldata bytes per multicall `eth_call`. */
export const SAMPLE_MULTICALL_BYTES = 8_192;

/** The part of Ponder's (or viem's) client the sampler reads through. */
export interface MulticallClient {
  multicall(args: never): Promise<unknown>;
}

export function sampleViews(client: MulticallClient): ViewClient {
  return {
    multicall: async (calls: readonly ContractCall[]) =>
      (await client.multicall({ contracts: calls, allowFailure: true, multicallAddress: MULTICALL3_ADDRESS, batchSize: SAMPLE_MULTICALL_BYTES } as never)) as readonly CallResult[],
  };
}
