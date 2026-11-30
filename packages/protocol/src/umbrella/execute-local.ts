// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Executes rehearsal plans only on a loopback Anvil node and clears settlement approvals on failure.
import { createPublicClient, createWalletClient, http, type Hex } from "viem";
import type { UmbrellaPlan } from "./operations.ts";

export async function executeLocalUmbrellaPlan(rpc: string, plan: UmbrellaPlan): Promise<Hex[]> {
  const endpoint = new URL(rpc);
  if (!["127.0.0.1", "localhost", "[::1]"].includes(endpoint.hostname)) throw new Error("Execution requires loopback Anvil");
  const client = createPublicClient({ transport: http(rpc, { timeout: 120_000 }) });
  const [chainId, version] = await Promise.all([client.getChainId(), client.request({ method: "web3_clientVersion" })]);
  if (![31337, 31338].includes(chainId) || chainId !== plan.chainId || !/^anvil\//i.test(version)) throw new Error("Execution requires the deployment's local Anvil chain");
  const wallet = createWalletClient({ transport: http(rpc, { timeout: 120_000 }) });
  const hashes: Hex[] = [];
  const send = async (call: typeof plan.transactions[number]) => {
    const estimate = await client.estimateGas({ account: plan.sender, to: call.to, data: call.data });
    const hash = await wallet.sendTransaction({ account: plan.sender, chain: null, to: call.to, data: call.data, gas: estimate * 13n / 10n + 25_000n });
    const receipt = await client.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") throw new Error(`Transaction reverted: ${hash}`);
    hashes.push(hash);
  };
  try { for (const call of plan.transactions.filter(c => !c.cleanup)) await send(call); }
  finally { for (const call of plan.transactions.filter(c => c.cleanup)) await send(call); }
  return hashes;
}
