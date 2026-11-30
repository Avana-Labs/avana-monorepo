// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Builds wallet-reviewable calls for AvanaUmbrella: escrow funding, offset allocation, settlement and escrow withdrawal.
import { encodeFunctionData, erc20Abi, isAddress, isAddressEqual, keccak256, parseAbi, toBytes, zeroAddress, type Address, type Hex, type PublicClient } from "viem";

export const UMBRELLA_VERSION = "avana-umbrella-1";
const OFFSET_MANAGER_ROLE = keccak256(toBytes("OFFSET_MANAGER_ROLE"));

export const umbrellaOperationsAbi = parseAbi([
  "function COVERAGE_MANAGER_ROLE() view returns (bytes32)",
  "function hasRole(bytes32,address) view returns (bool)",
  "function SLASHED_FUNDS_RECIPIENT() view returns (address)",
  "function getCoveredSpokes(address,uint256) view returns (address[])",
  "function getDeficitOffset(address,uint256,address) view returns (uint256)",
  "function getPendingDeficit(address,uint256,address) view returns (uint256)",
  "function getEscrowAssets(address,uint256) view returns (uint256)",
  "function getOffsetWithdrawal(address,uint256) view returns ((uint256 amount, address to, uint40 readyAt))",
  "function isSpokeSlashable(address,uint256,address) view returns (bool,uint256)",
  "function fundDeficitOffset(address,uint256,uint256) returns (uint256)",
  "function setDeficitOffset(address,uint256,address,uint256)",
  "function settle(address,uint256,address) returns ((uint256 offsetCovered, uint256 slashed, uint256 pendingCovered))",
  "function coverPendingDeficit(address,uint256,address,uint256) returns (uint256)",
  "function requestOffsetWithdrawal(address,uint256,uint256,address)",
  "function executeOffsetWithdrawal(address,uint256) returns (uint256)",
]);
const sharesAbi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function convertToAssets(uint256) view returns (uint256)",
  "function redeem(uint256,address,address) returns (uint256)",
]);
const hubAbi = parseAbi([
  "function getAssetUnderlyingAndDecimals(uint256) view returns (address,uint8)",
  "function getSpokeDeficitRay(uint256,address) view returns (uint256)",
  "function getSpokeConfig(uint256,address) view returns ((uint40 addCap,uint40 drawCap,uint24 riskPremiumThreshold,bool active,bool halted))",
  "function previewRemoveByAssets(uint256,uint256) view returns (uint256)",
  "function previewAddByShares(uint256,uint256) view returns (uint256)",
]);
const RAY = 10n ** 27n;
export type UmbrellaRecord = {
  chainId: number; version: string; hub: Address; asset: Address; assetId: number; spoke: Address;
  umbrella: Address; stakeToken: Address; tokenizationSpoke: Address; offsetWallet: Address; slashCollector: Address;
};
export type UmbrellaOperation = "fund" | "allocate" | "settle" | "settle-pending" | "withdraw-request" | "withdraw-execute";
export const UMBRELLA_OPERATIONS: readonly UmbrellaOperation[] = ["fund", "allocate", "settle", "settle-pending", "withdraw-request", "withdraw-execute"];
export type UmbrellaCall = { to: Address; value: "0"; data: Hex; description: string; cleanup?: boolean };
export type UmbrellaPlan = {
  action: UmbrellaOperation; sender: Address; chainId: number; blockNumber: bigint;
  asset: Address; spoke: Address; amount: bigint; assetsToPay: bigint; transactions: UmbrellaCall[]; note?: string;
};

/** Validates public deployment records; never accepts a zero address. */
export function parseUmbrellaRecords(value: unknown): UmbrellaRecord[] {
  const rows: unknown[] = Array.isArray(value) ? value : [value];
  if (!rows.length) throw new Error("No Umbrella deployments configured");
  for (const row of rows) {
    if (!row || typeof row !== "object") throw new Error("Invalid Umbrella deployment record");
    const r = row as Record<string, unknown>;
    if (r.version !== UMBRELLA_VERSION) throw new Error("Unreviewed Umbrella version");
    for (const field of ["hub", "asset", "spoke", "umbrella", "stakeToken", "tokenizationSpoke", "offsetWallet", "slashCollector"]) {
      if (typeof r[field] !== "string" || !isAddress(r[field]) || isAddressEqual(r[field], zeroAddress)) throw new Error(`Invalid ${field}`);
    }
    for (const field of ["chainId", "assetId"]) if (!Number.isSafeInteger(r[field]) || Number(r[field]) < (field === "chainId" ? 1 : 0)) throw new Error(`Invalid ${field}`);
  }
  return rows as UmbrellaRecord[];
}

/** Reads one block and returns explicit calls. It never signs, sends, swaps or raises borrowing caps. `to` is the
 * escrow withdrawal receiver (default: the sender). */
export async function buildUmbrellaPlan(client: PublicClient, record: UmbrellaRecord, action: UmbrellaOperation, sender: Address, requested: bigint, to: Address = sender): Promise<UmbrellaPlan> {
  parseUmbrellaRecords(record);
  if (!UMBRELLA_OPERATIONS.includes(action)) throw new Error("Unknown Umbrella operation");
  const amountless = action === "allocate" || action === "settle" || action === "withdraw-execute";
  if (!isAddress(sender) || isAddressEqual(sender, zeroAddress) || requested < 0n || (requested === 0n && !amountless)) throw new Error("A sender and positive amount are required");
  const chainId = await client.getChainId();
  if (chainId !== record.chainId) throw new Error("RPC chain does not match the deployment");
  const blockNumber = await client.getBlockNumber();
  const { hub, asset, assetId, umbrella, spoke } = record;
  const id = BigInt(assetId);
  const scope = [hub, id, spoke] as const;
  const read = <T>(address: Address, abi: readonly unknown[], functionName: string, args: readonly unknown[] = []) =>
    client.readContract({ address, abi: abi as never, functionName: functionName as never, args: args as never, blockNumber }) as Promise<T>;
  const [underlying] = await read<readonly [Address, number]>(hub, hubAbi, "getAssetUnderlyingAndDecimals", [id]);
  if (!isAddressEqual(underlying, asset)) throw new Error("Deployment asset does not match the Hub asset");
  const tokenCall = (token: Address, fn: "approve" | "transfer", target: Address, amount: bigint, description: string, cleanup = false): UmbrellaCall => ({
    to: token, value: "0", data: encodeFunctionData({ abi: erc20Abi, functionName: fn, args: [target, amount] }), description, ...(cleanup ? { cleanup: true } : {}),
  });
  const call = (data: Hex, description: string): UmbrellaCall => ({ to: umbrella, value: "0", data, description });
  const umbrellaData = (functionName: string, args: readonly unknown[]) => encodeFunctionData({ abi: umbrellaOperationsAbi, functionName: functionName as never, args: args as never });
  const balance = (owner: Address) => read<bigint>(asset, erc20Abi, "balanceOf", [owner]);
  const requireRole = async (role: Hex) => { if (!await read<boolean>(umbrella, umbrellaOperationsAbi, "hasRole", [role, sender])) throw new Error("Sender lacks the required Umbrella role"); };
  const plan: UmbrellaPlan = { action, sender, chainId, blockNumber, asset, spoke, amount: requested, assetsToPay: 0n, transactions: [] };

  if (action === "fund") {
    if (await balance(sender) < requested) throw new Error("Insufficient funding-wallet balance");
    plan.assetsToPay = requested;
    plan.transactions = [
      tokenCall(asset, "approve", umbrella, 0n, "Clear an existing allowance before approval"),
      tokenCall(asset, "approve", umbrella, requested, "Approve only this escrow funding"),
      call(umbrellaData("fundDeficitOffset", [hub, id, requested]), "Add the debt asset to the Umbrella's offset escrow as Hub supply"),
      tokenCall(asset, "approve", umbrella, 0n, "Clear any remaining allowance", true),
    ];
    return plan;
  }
  if (action === "allocate") {
    await requireRole(OFFSET_MANAGER_ROLE);
    const covered = await read<Address[]>(umbrella, umbrellaOperationsAbi, "getCoveredSpokes", [hub, id]);
    if (!covered.some(s => isAddressEqual(s, spoke))) throw new Error("Spoke is not covered");
    const [current, escrow] = await Promise.all([
      read<bigint>(umbrella, umbrellaOperationsAbi, "getDeficitOffset", scope),
      read<bigint>(umbrella, umbrellaOperationsAbi, "getEscrowAssets", [hub, id]),
    ]);
    const others = await Promise.all(covered.filter(s => !isAddressEqual(s, spoke)).map(s => read<bigint>(umbrella, umbrellaOperationsAbi, "getDeficitOffset", [hub, id, s])));
    if (requested > current && others.reduce((a, b) => a + b, requested) > escrow) throw new Error("Combined Spoke offsets exceed the funded escrow");
    if (requested < current) plan.note = "A reduction is scheduled: it applies 22 days later through executeDeficitOffsetReduction.";
    plan.transactions.push(call(umbrellaData("setDeficitOffset", [...scope, requested]), "Set this Spoke's funded first-loss offset"));
    return plan;
  }
  if (action === "settle") {
    const [deficitRay, pending, offset, slashable] = await Promise.all([
      read<bigint>(hub, hubAbi, "getSpokeDeficitRay", [id, spoke]),
      read<bigint>(umbrella, umbrellaOperationsAbi, "getPendingDeficit", scope),
      read<bigint>(umbrella, umbrellaOperationsAbi, "getDeficitOffset", scope),
      read<readonly [boolean, bigint]>(umbrella, umbrellaOperationsAbi, "isSpokeSlashable", scope),
    ]);
    const open = (deficitRay + RAY - 1n) / RAY - pending;
    if (open <= 0n || (offset === 0n && !slashable[0])) throw new Error("No eligible deficit to settle");
    plan.transactions.push(call(umbrellaData("settle", scope), "Cover the offset from escrow, then slash and settle the rest"));
    return plan;
  }
  if (action === "withdraw-request") {
    await requireRole(OFFSET_MANAGER_ROLE);
    if (!isAddress(to) || isAddressEqual(to, zeroAddress)) throw new Error("A withdrawal receiver is required");
    const escrow = await read<bigint>(umbrella, umbrellaOperationsAbi, "getEscrowAssets", [hub, id]);
    if (requested > escrow) throw new Error("The escrow holds less than the withdrawal");
    plan.note = "Executable 22 days after it is mined, while no covered Spoke has a deficit its offset owes.";
    plan.transactions.push(call(umbrellaData("requestOffsetWithdrawal", [hub, id, requested, to]), "Schedule an escrow withdrawal"));
    return plan;
  }
  if (action === "withdraw-execute") {
    await requireRole(OFFSET_MANAGER_ROLE);
    const w = await read<{ amount: bigint; to: Address; readyAt: number }>(umbrella, umbrellaOperationsAbi, "getOffsetWithdrawal", [hub, id]);
    if (w.readyAt === 0) throw new Error("No escrow withdrawal is scheduled");
    const block = await client.getBlock({ blockNumber });
    if (block.timestamp < BigInt(w.readyAt)) throw new Error("The 22-day notice has not elapsed");
    plan.amount = w.amount;
    plan.transactions.push(call(umbrellaData("executeOffsetWithdrawal", [hub, id]), "Withdraw the scheduled escrow amount"));
    return plan;
  }

  // settle-pending: the slashed funds recipient pays slashed stake that could not be settled in the slashing call.
  await requireRole(await read<Hex>(umbrella, umbrellaOperationsAbi, "COVERAGE_MANAGER_ROLE"));
  const recipient = await read<Address>(umbrella, umbrellaOperationsAbi, "SLASHED_FUNDS_RECIPIENT");
  if (!isAddressEqual(sender, recipient)) throw new Error("Settlement must use the configured slash recipient");
  const [deficitRay, pending, config, shares] = await Promise.all([
    read<bigint>(hub, hubAbi, "getSpokeDeficitRay", [id, spoke]),
    read<bigint>(umbrella, umbrellaOperationsAbi, "getPendingDeficit", scope),
    read<{ active: boolean; halted: boolean }>(hub, hubAbi, "getSpokeConfig", [id, umbrella]),
    read<bigint>(record.tokenizationSpoke, sharesAbi, "balanceOf", [sender]),
  ]);
  if (!config.active || config.halted) throw new Error("Umbrella is inactive or halted on the Hub asset");
  const deficit = (deficitRay + RAY - 1n) / RAY;
  const available = pending < deficit ? pending : deficit;
  plan.amount = requested < available ? requested : available;
  if (plan.amount === 0n) throw new Error("No eligible deficit to settle");
  const sharesValue = shares ? await read<bigint>(record.tokenizationSpoke, sharesAbi, "convertToAssets", [shares]) : 0n;
  const hubShares = await read<bigint>(hub, hubAbi, "previewRemoveByAssets", [id, plan.amount]);
  plan.assetsToPay = await read<bigint>(hub, hubAbi, "previewAddByShares", [id, hubShares]);
  if (plan.assetsToPay > requested) throw new Error("Hub rounding exceeds the spending limit; allow a small explicit margin");
  if (await balance(sender) + sharesValue < plan.assetsToPay) throw new Error("Insufficient settlement-wallet balance");
  if (shares) {
    plan.transactions.push({ to: record.tokenizationSpoke, value: "0", data: encodeFunctionData({ abi: sharesAbi, functionName: "redeem", args: [shares, sender, sender] }), description: "Redeem forwarded supply shares for the debt asset" });
  }
  plan.transactions.push(
    tokenCall(asset, "approve", umbrella, 0n, "Clear an existing allowance before approval"),
    tokenCall(asset, "approve", umbrella, plan.assetsToPay, "Approve only this settlement payment"),
    call(umbrellaData("coverPendingDeficit", [...scope, plan.amount]), "Settle the pending deficit into the Hub"),
    tokenCall(asset, "approve", umbrella, 0n, "Clear any remaining settlement allowance", true),
  );
  return plan;
}
