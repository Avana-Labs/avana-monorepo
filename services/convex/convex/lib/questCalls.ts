// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// What a wallet's own transaction must have called for its intent kind to earn a quest. The kind is the client's word
// for it, and any transfer to oneself could be named a swap, a stake or a loop. Every app action is one call to an
// Avana router (contracts/design/routers.md), a swap one call to a swap venue's router, all named in the manifest.
// A wallet that batches calls itself instead, in its own encoding: there the events of those contracts are the proof.

import { avanaActionRouterAbi, avanaBorrowRouterAbi } from "@avana/protocol/abis";
import { type Abi, type AbiFunction, toFunctionSelector } from "viem";
import type { Doc } from "../_generated/dataModel";
import { FEE_PAID_TOPIC, type ReceiptLog, topicOf } from "./feePoints.ts";
import { externalAddress, swapContracts } from "./swapContracts.ts";

/** The router functions that carry out each kind that earns a quest (lib/rewards.ts QUEST_OF_INTENT_KIND), but swap. */
const ROUTER_CALLS: Readonly<Record<string, { router: "actionRouter" | "borrowRouter"; functions: readonly string[] }>> = {
  supply: { router: "actionRouter", functions: ["supply"] },
  stake: { router: "actionRouter", functions: ["stake"] },
  borrow: { router: "borrowRouter", functions: ["borrow"] },
  repay: { router: "borrowRouter", functions: ["repay"] },
  repayWithCollateral: { router: "borrowRouter", functions: ["repayWithCollateral"] },
  pledge: { router: "borrowRouter", functions: ["pledge", "addLiquidity"] },
  addCollateral: { router: "borrowRouter", functions: ["pledge", "addLiquidity"] },
  loop: { router: "borrowRouter", functions: ["loop"] },
};

const selectorsOf = (abi: Abi, functions: readonly string[]) =>
  abi.filter((item): item is AbiFunction => item.type === "function" && functions.includes(item.name)).map((item) => toFunctionSelector(item));

type Manifest = Pick<Doc<"deployments">, "chainId" | "nativeUsdFeed" | "external" | "routers">;

const V4_SWAP_TOPIC = "0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f";

/** keccak256 of the pools' `Swap` events, and the topic that names the router that called: v3 (and Slipstream), v4. */
const SWAP_SENDER_TOPIC: Readonly<Record<string, number>> = {
  "0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67": 1,
  [V4_SWAP_TOPIC]: 2,
};

/** Whether `router` swapped in a pool: its other commands (a plain transfer, a wrap) are no swap. */
const swapped = (logs: readonly ReceiptLog[], router: string) =>
  logs.some((log) => {
    const sender = SWAP_SENDER_TOPIC[log.topics[0]?.toLowerCase() ?? ""];
    return sender !== undefined && log.topics[sender]?.toLowerCase().endsWith(router.slice(2)) === true;
  });

/** Whether the call is the one the app sends for `kind` on this deployment. */
export function isQuestCall(manifest: Manifest, kind: string, call: { to?: string | null; input: string }, logs: readonly ReceiptLog[]): boolean {
  const to = call.to?.toLowerCase();
  if (!to) return false;
  if (kind === "swap")
    return swapContracts(manifest.chainId, manifest.nativeUsdFeed, manifest.external ?? []).venues.some((venue) => venue.router.toLowerCase() === to) && swapped(logs, to);
  const action = ROUTER_CALLS[kind];
  if (!action || manifest.routers?.[action.router].toLowerCase() !== to) return false;
  const abi: Abi = action.router === "actionRouter" ? avanaActionRouterAbi : avanaBorrowRouterAbi;
  return selectorsOf(abi, action.functions).includes(call.input.slice(0, 10).toLowerCase() as `0x${string}`);
}

/**
 * Whether `wallet` swapped in a batch it sent to itself: the manifest's v4 PoolManager says the swap router called it.
 * Any contract can emit a `Swap` event, so only the PoolManager's counts.
 */
export function isBatchedSwap(manifest: Manifest, wallet: string, call: { to?: string | null }, logs: readonly ReceiptLog[]): boolean {
  if (call.to?.toLowerCase() !== wallet.toLowerCase()) return false;
  const external = manifest.external ?? [];
  const poolManager = externalAddress(external, "uniswap-v4", ["PoolManager"])?.toLowerCase();
  const router = swapContracts(manifest.chainId, manifest.nativeUsdFeed, external).venues.find((v) => v.venue === "uniswap-v4")?.router.toLowerCase();
  if (!poolManager || !router) return false;
  return swapped(logs.filter((log) => log.address.toLowerCase() === poolManager && log.topics[0]?.toLowerCase() === V4_SWAP_TOPIC), router);
}

/**
 * Whether the router of `kind` says `wallet` itself did it, in a batch the wallet sent to itself or a transaction
 * another address sent (a smart wallet's bundler): the fee it charged names the wallet and the function called. Anyone
 * may repay for a wallet, and what they sent proves nothing it did. A swap names no wallet, so one another address sent
 * proves none.
 */
export function isQuestFee(manifest: Manifest, kind: string, wallet: string, logs: readonly ReceiptLog[]): boolean {
  const action = Object.hasOwn(ROUTER_CALLS, kind) ? ROUTER_CALLS[kind] : undefined;
  const router = action && manifest.routers?.[action.router].toLowerCase();
  if (!action || !router) return false;
  const abi: Abi = action.router === "actionRouter" ? avanaActionRouterAbi : avanaBorrowRouterAbi;
  const selectors: readonly string[] = selectorsOf(abi, action.functions);
  return logs.some(
    (log) =>
      log.address.toLowerCase() === router &&
      log.topics[0]?.toLowerCase() === FEE_PAID_TOPIC &&
      log.topics[1]?.toLowerCase() === topicOf(wallet) &&
      selectors.includes(log.topics[2]?.slice(0, 10).toLowerCase() ?? ""),
  );
}
