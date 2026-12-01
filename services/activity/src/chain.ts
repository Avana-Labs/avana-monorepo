// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// RPC access for the activity tool: reads, and transactions that are simulated, sent with a padded gas limit and
// waited for. A wallet signs with its keystore key; on Anvil a wallet with no key sends unlocked (impersonated), as
// the local rehearsal's scripted actors do. Every receipt is recorded with its gas cost.

import {
  type Abi,
  type Address,
  type Chain as ViemChain,
  type Hex,
  type LocalAccount,
  type PublicClient,
  type TransactionReceipt,
  createPublicClient,
  createWalletClient,
  defineChain,
  http,
} from "viem";
import { paddedGasLimit } from "@avana/services-common/gas";
import {
  aaveAdapterAbi,
  aaveV4HubAbi,
  aaveV4SpokeAbi,
  avanaActionRouterAbi,
  avanaBorrowRouterAbi,
  lpVaultAbi,
  riskModuleAbi,
  vaultTokenAbi,
} from "@avana/protocol/abis";

/** A wallet that sends: with its key, or unlocked on Anvil (`account` null). */
export interface Actor {
  readonly address: Address;
  readonly account: LocalAccount | null;
}

export interface TxRecord {
  readonly label: string;
  readonly from: Address;
  readonly hash: Hex;
  readonly block: bigint;
  readonly gasUsed: bigint;
  readonly costWei: bigint;
}

export interface Call {
  readonly address: Address;
  readonly abi: Abi | readonly unknown[];
  readonly functionName: string;
  readonly args?: readonly unknown[];
  readonly value?: bigint;
}

/** Every Avana and Aave V4 error, so a revert is decoded by name whichever contract raised it. */
const ERRORS = [
  ...avanaActionRouterAbi,
  ...avanaBorrowRouterAbi,
  ...aaveAdapterAbi,
  ...lpVaultAbi,
  ...vaultTokenAbi,
  ...riskModuleAbi,
  ...aaveV4SpokeAbi,
  ...aaveV4HubAbi,
].filter((i) => (i as { type: string }).type === "error");

const withErrors = (abi: Abi | readonly unknown[]) => [...(abi as readonly unknown[]), ...ERRORS] as Abi;

/** A loaded node answers a burst slowly: viem's default 10 s request timeout is too short there. */
const RPC_TIMEOUT_MS = 120_000;

export class Chain {
  readonly client: PublicClient;
  readonly viemChain: ViemChain;
  readonly records: TxRecord[] = [];
  readonly failures: string[] = [];
  /** Called with the cost of every mined transaction (the daily gas budget). */
  onCost: (wei: bigint) => void = () => undefined;

  constructor(
    readonly rpcUrl: string,
    readonly chainId: number,
  ) {
    this.viemChain = defineChain({ id: chainId, name: `chain-${chainId}`, nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [rpcUrl] } } });
    this.client = createPublicClient({ chain: this.viemChain, transport: http(rpcUrl, { timeout: RPC_TIMEOUT_MS }) }) as PublicClient;
  }

  read<T>(address: Address, abi: Abi | readonly unknown[], functionName: string, args: readonly unknown[] = []): Promise<T> {
    return this.client.readContract({ address, abi: abi as Abi, functionName, args } as never) as Promise<T>;
  }

  rpc<T = unknown>(method: string, params: readonly unknown[] = []): Promise<T> {
    return this.client.request({ method, params } as never) as Promise<T>;
  }

  async now(): Promise<bigint> {
    return (await this.client.getBlock()).timestamp;
  }

  private wallet(actor: Actor) {
    return createWalletClient({ account: actor.account ?? actor.address, chain: this.viemChain, transport: http(this.rpcUrl, { timeout: RPC_TIMEOUT_MS }) });
  }

  private async record(label: string, from: Address, receipt: TransactionReceipt): Promise<void> {
    const costWei = receipt.gasUsed * receipt.effectiveGasPrice;
    this.records.push({ label, from, hash: receipt.transactionHash, block: receipt.blockNumber, gasUsed: receipt.gasUsed, costWei });
    this.onCost(costWei);
  }

  /**
   * Simulates `call` as `actor`, sends it with a padded estimate and waits for the receipt; returns the simulated
   * result. Throws on a revert (simulated or mined), with the decoded error.
   */
  async send<T = unknown>(label: string, actor: Actor, call: Call): Promise<{ result: T; receipt: TransactionReceipt }> {
    const abi = withErrors(call.abi);
    const base = { address: call.address, abi, functionName: call.functionName, args: call.args ?? [], value: call.value, account: actor.account ?? actor.address } as never;
    const { request, result } = await this.client.simulateContract(base);
    // Estimated in the latest block, mined in the next: every Hub accrual written then costs more, so the limit is padded.
    const gas = paddedGasLimit(await this.client.estimateContractGas(base));
    const hash = await this.wallet(actor).writeContract({ ...(request as object), gas } as never);
    const receipt = await this.client.waitForTransactionReceipt({ hash, timeout: RPC_TIMEOUT_MS });
    await this.record(label, actor.address, receipt);
    if (receipt.status !== "success") throw new Error(`${label}: mined reverted (${hash})`);
    return { result: result as T, receipt };
  }

  /** Sends ether. */
  async sendValue(label: string, actor: Actor, to: Address, value: bigint): Promise<TransactionReceipt> {
    const hash = await this.wallet(actor).sendTransaction({ to, value } as never);
    const receipt = await this.client.waitForTransactionReceipt({ hash, timeout: RPC_TIMEOUT_MS });
    await this.record(label, actor.address, receipt);
    if (receipt.status !== "success") throw new Error(`${label}: mined reverted (${hash})`);
    return receipt;
  }
}

/** The first revert reason viem decoded along an error's cause chain, else its first line. */
export function errorName(e: unknown): string {
  let cur = e as { data?: { errorName?: string; args?: readonly unknown[] }; shortMessage?: string; cause?: unknown; message?: string } | undefined;
  for (let i = 0; cur && i < 8; i++) {
    if (cur.data?.errorName) return `${cur.data.errorName}(${(cur.data.args ?? []).map(String).join(", ")})`;
    cur = cur.cause as typeof cur;
  }
  const first = e as { shortMessage?: string; message?: string };
  return (first.shortMessage ?? first.message ?? String(e)).split("\n")[0]!;
}
