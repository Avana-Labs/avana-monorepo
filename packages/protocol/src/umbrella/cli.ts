#!/usr/bin/env node
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Manual Safe-calldata proposals by default; transaction execution is restricted to local Anvil.
import { readFileSync } from "node:fs";
import { createPublicClient, erc20Abi, http, isAddress, isAddressEqual, parseUnits, type Address, type PublicClient } from "viem";
import { buildUmbrellaPlan, parseUmbrellaRecords, UMBRELLA_OPERATIONS, type UmbrellaOperation } from "./operations.ts";
import { executeLocalUmbrellaPlan } from "./execute-local.ts";

const [action, ...args] = process.argv.slice(2);
const opt = (name: string) => { const i = args.indexOf(`--${name}`); return i < 0 ? undefined : args[i + 1]; };
const need = (name: string) => { const value = opt(name); if (!value) throw new Error(`--${name} is required`); return value; };
async function main() {
  if (!UMBRELLA_OPERATIONS.includes(action as UmbrellaOperation)) throw new Error(`Use ${UMBRELLA_OPERATIONS.join(", ")} with --deployments, --asset, --sender, --amount and --rpc-env (or --rpc for localhost). Allocation and settlement also require --spoke; withdraw-request takes --to.`);
  const rpc = opt("rpc") ?? process.env[opt("rpc-env") ?? "RPC_ANVIL"];
  if (!rpc) throw new Error("RPC environment variable is unset");
  const client = createPublicClient({ transport: http(rpc, { timeout: 120_000 }) }) as PublicClient;
  const rows = parseUmbrellaRecords(JSON.parse(readFileSync(need("deployments"), "utf8")));
  const symbol = need("asset");
  const spoke = opt("spoke");
  const perSpoke = action === "allocate" || action === "settle" || action === "settle-pending";
  if (perSpoke && (!spoke || !isAddress(spoke))) throw new Error("--spoke is required for allocation and settlement");
  const chainId = await client.getChainId();
  const candidates = rows.filter(r => r.chainId === chainId && (!spoke || isAddressEqual(r.spoke, spoke as Address)));
  const matching = [];
  for (const r of candidates) if (await client.readContract({ address: r.asset, abi: erc20Abi, functionName: "symbol" }) === symbol) matching.push(r);
  const record = matching[0];
  if (!record) throw new Error("No matching deployment for the chain, asset and Spoke");
  if (matching.some(r => !isAddressEqual(r.asset, record.asset) || !isAddressEqual(r.hub, record.hub) || !isAddressEqual(r.umbrella, record.umbrella))) throw new Error("Ambiguous asset deployment; select a Spoke");
  const sender = need("sender"); if (!isAddress(sender)) throw new Error("Invalid sender");
  const decimals = await client.readContract({ address: record.asset, abi: erc20Abi, functionName: "decimals" });
  const amount = opt("amount") ?? (action === "settle" || action === "withdraw-execute" ? "0" : need("amount"));
  if (!/^\d+(\.\d+)?$/.test(amount) || (amount.split(".")[1]?.length ?? 0) > decimals) throw new Error("Amount must use the token's exact decimal precision");
  const to = opt("to") ?? sender; if (!isAddress(to)) throw new Error("Invalid --to");
  const plan = await buildUmbrellaPlan(client, record, action as UmbrellaOperation, sender, parseUnits(amount, decimals), to);
  if (!args.includes("--execute-local")) {
    process.stdout.write(JSON.stringify(plan, (_, value) => typeof value === "bigint" ? value.toString() : value, 2) + "\n");
    return;
  }
  for (const hash of await executeLocalUmbrellaPlan(rpc, plan)) process.stdout.write(`${action}: ${hash}\n`);
}
main().catch(error => { process.stderr.write(String(error.shortMessage ?? error.message).replace(/https?:\/\/\S+/g, "<RPC>") + "\n"); process.exitCode = 1; });
