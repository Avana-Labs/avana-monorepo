// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The LoopHook (every hook a Uniswap v4 LPVault approves), its LoopExecutor and the Uniswap v4 LPVault's own events.
// Each is written to `event_log` for the export; Convex builds the Loop markets, executions and cashflow from them
// (convex/loop.ts).
// - `PoolRegistered`: the pool key's hook is read from `poolKey(poolId)` at the log's block and stored with the log's
//   arguments as `hooks` (the event does not carry it); the zero address for a hookless pool.
// - `HookApprovalSet`: an approved hook's executor is read (`EXECUTOR()`, confirmed by the executor's `HOOK()`) into
//   `loop_executor`. A hook without an executor (not a LoopHook) is approved with none.
// - Uniswap's `FeeConfigUpdated` (StablePair or VolatilePair, sources `LoopHookStable` and `LoopHookVolatile`): a Loop
//   pool's fee mode and configuration; VolatilePair's `FeeStateUpdated` at the first swap of each block.
// - `LoopExecuted`, `UnwindExecuted`: matched by topic, kept only from a `loop_executor` address. The NFT's `nft` series
//   gets the execution and its one-time costs: the swap fees of the transaction's own swaps in the NFT's pool
//   (src/handlers/poolManager.ts records them) and the gas paid.

import { scopeKey } from "@avana/services-common";
import { type Context, ponder } from "ponder:registry";
import schema from "ponder:schema";
import { manifests } from "../config/integrations.ts";
import { loopExecutorAbi, loopHookAbi, uniswapV4IntegrationAbi } from "../config/loopAbis.ts";
import { logOnly } from "../lib/logOnly.ts";
import { type LogEventLike, recordLog } from "../lib/record.ts";
import { writeObservation } from "../lib/seriesWrite.ts";
import { stateReadBlock } from "../lib/stateFloor.ts";

ponder.on("UniswapV4Integration:PoolRegistered", async ({ event, context }) => {
  const key = (await context.client.readContract({
    address: event.log.address,
    abi: uniswapV4IntegrationAbi,
    functionName: "poolKey",
    args: [event.args.poolId],
    // At the log's block, or at the state floor of a restored development node (lib/stateFloor.ts).
    blockNumber: stateReadBlock(context.chain.id, event.block.number),
  })) as { hooks: `0x${string}` };
  await recordLog({ ...event, args: { ...event.args, hooks: key.hooks.toLowerCase() } } as unknown as LogEventLike, context, "UniswapV4Integration.PoolRegistered");
});

ponder.on("UniswapV4Integration:HookApprovalSet", async ({ event, context }) => {
  const p = await recordLog(event as unknown as LogEventLike, context, "UniswapV4Integration.HookApprovalSet");
  if (!event.args.approved) return;
  const hook = event.args.hook.toLowerCase() as `0x${string}`;
  const read = <T>(address: `0x${string}`, abi: typeof loopHookAbi | typeof loopExecutorAbi, functionName: "EXECUTOR" | "HOOK") =>
    context.client.readContract({ address, abi, functionName, blockNumber: stateReadBlock(context.chain.id, event.block.number) } as never) as Promise<T>;
  let executor: `0x${string}`;
  try {
    executor = (await read<`0x${string}`>(hook, loopHookAbi, "EXECUTOR")).toLowerCase() as `0x${string}`;
    if ((await read<string>(executor, loopExecutorAbi, "HOOK")).toLowerCase() !== hook) return;
  } catch {
    // Another approved hook, without a LoopExecutor.
    return;
  }
  const values = { hook, lpVault: event.log.address.toLowerCase() as `0x${string}`, approvedBlock: p.blockNumber };
  await context.db.insert(schema.loopExecutor).values({ chainId: p.chainId, executor, ...values }).onConflictDoUpdate(values);
});

logOnly("LoopHookStable", ["FeeConfigUpdated"]);
logOnly("LoopHookVolatile", ["FeeConfigUpdated", "FeeStateUpdated"]);

type Receipt = { gasUsed: bigint; effectiveGasPrice: bigint } | undefined;
type ExecutionEvent = LogEventLike & { args: { positionKey: `0x${string}` }; transactionReceipt?: Receipt };

/** The pledged position a loop or unwind ran on: the Uniswap v4 LPVault of the chain holding it. Fails closed. */
async function positionOf(context: Context, chainId: number, positionKey: `0x${string}`) {
  const vaults = (manifests().get(chainId)?.avana.integrations ?? []).filter((x) => x.kind === "uniswap-v4").map((x) => x.lpVault.address.toLowerCase() as `0x${string}`);
  for (const lpVault of vaults) {
    const row = await context.db.find(schema.position, { chainId, lpVault, positionKey });
    if (row) return row;
  }
  throw new Error(`loop execution for position ${positionKey} on chain ${chainId} without its PositionPledged`);
}

async function execution(event: ExecutionEvent, context: Context, kind: "LoopExecuted" | "UnwindExecuted") {
  // Matched by topic: only an approved LoopHook's executor counts.
  if (!(await context.db.find(schema.loopExecutor, { chainId: context.chain.id, executor: event.log.address.toLowerCase() as `0x${string}` }))) return;
  const p = await recordLog(event, context, `LoopExecutor.${kind}`);
  if (!p.fresh) return;
  const position = await positionOf(context, p.chainId, event.args.positionKey);
  const swaps = position.poolId ? await context.db.find(schema.v4TxSwapFee, { chainId: p.chainId, poolId: position.poolId }) : null;
  const own = swaps && swaps.txHash.toLowerCase() === p.txHash.toLowerCase() ? swaps : null;
  const r = event.transactionReceipt;
  await writeObservation(context, {
    chainId: p.chainId,
    kind: "nft",
    key: scopeKey(p.chainId, position.lpVault, position.positionKey),
    timestamp: Number(p.blockTimestamp),
    blockNumber: p.blockNumber,
    values: {
      [kind === "LoopExecuted" ? "loops" : "unwinds"]: "1",
      executionSwapFees0: (own?.fee0 ?? 0n).toString(10),
      executionSwapFees1: (own?.fee1 ?? 0n).toString(10),
      ...(r ? { executionGasWei: (r.gasUsed * r.effectiveGasPrice).toString(10) } : {}),
    },
  });
}

ponder.on("LoopExecutor:LoopExecuted", async ({ event, context }) => execution(event as unknown as ExecutionEvent, context, "LoopExecuted"));
ponder.on("LoopExecutor:UnwindExecuted", async ({ event, context }) => execution(event as unknown as ExecutionEvent, context, "UnwindExecuted"));
