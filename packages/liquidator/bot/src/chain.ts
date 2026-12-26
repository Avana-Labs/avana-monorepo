// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The narrow chain surface the bot uses: viem's public and wallet client methods, so tests can stand in for a node.

import type { Abi, Address, Hash, Hex } from "viem";

export interface ReadCall {
  readonly address: Address;
  readonly abi: Abi;
  readonly functionName: string;
  readonly args?: readonly unknown[];
}

export interface WriteCall extends ReadCall {
  readonly account: Address;
}

export interface Chain {
  getBlockNumber(): Promise<bigint>;
  /** `AccountCreated` logs of one adapter or several in one query; `adapter` names the log's emitter when known. */
  getAccountCreatedLogs(adapter: Address | readonly Address[], fromBlock: bigint, toBlock: bigint): Promise<readonly { account: Address; marketId: bigint; adapter?: Address }[]>;
  read<T>(call: ReadCall): Promise<T>;
  /** Simulates the call from `account` and returns its result; throws on a revert. */
  simulate<T>(call: WriteCall): Promise<T>;
  /** Sends the call and waits for its receipt; throws on a revert. */
  send(call: WriteCall): Promise<Hash>;
  /**
   * Broadcast without waiting. Supported by the production reader for a non-blocking pass. With `replaces`, the call
   * takes that transaction's nonce at higher fees while its nonce is still open, so it replaces it.
   */
  submit?(call: WriteCall, replaces?: Hash): Promise<Hash>;
  receipt?(hash: Hash): Promise<"pending" | "success" | "reverted">;
  /** Whether the sender's mined nonce passed this transaction's nonce: with no receipt, it was replaced and never mines. */
  nonceUsed?(hash: Hash): Promise<boolean>;
  /** Frees this transaction's nonce with an empty self-transfer at higher fees, so later sends are not held behind it. */
  cancel?(hash: Hash): Promise<Hash | null>;
}

export type { Hex };
