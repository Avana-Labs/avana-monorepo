// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { beforeEach, describe, expect, it, vi } from "vitest";
import { decodeFunctionData, erc20Abi, parseAbi, type Address, type PublicClient } from "viem";
import { buildUmbrellaPlan, parseUmbrellaRecords, umbrellaOperationsAbi, UMBRELLA_VERSION, type UmbrellaRecord } from "../src/umbrella/operations.ts";

const addr = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as Address;
const record: UmbrellaRecord = { chainId: 31337, version: UMBRELLA_VERSION, hub: addr(1), asset: addr(2), assetId: 1, spoke: addr(3), umbrella: addr(4), stakeToken: addr(5), tokenizationSpoke: addr(11), offsetWallet: addr(6), slashCollector: addr(7) };
const RAY = 10n ** 27n;
const initial = { chain: 31337, underlying: record.asset, balance: 1000n, role: true, deficit: 100n, pending: 10n, offset: 25n, otherOffset: 0n, escrow: 100n, rounding: 0n, active: true, slashable: true, shares: 0n, readyAt: 0, now: 1000n };
const state = { ...initial };
const read = vi.fn(async ({ address, functionName, args }: { address: Address; functionName: string; args: readonly unknown[] }) => {
  switch (functionName) {
    case "getAssetUnderlyingAndDecimals": return [state.underlying, 6];
    case "balanceOf": return address === record.tokenizationSpoke ? state.shares : state.balance;
    case "hasRole": return state.role;
    case "COVERAGE_MANAGER_ROLE": return `0x${"11".repeat(32)}`;
    case "SLASHED_FUNDS_RECIPIENT": return record.slashCollector;
    case "getCoveredSpokes": return [record.spoke, addr(8)];
    case "getSpokeDeficitRay": return state.deficit * RAY;
    case "getPendingDeficit": return state.pending;
    case "getDeficitOffset": return args[2] === record.spoke ? state.offset : state.otherOffset;
    case "getEscrowAssets": return state.escrow;
    case "isSpokeSlashable": return [state.slashable, 0n];
    case "getOffsetWithdrawal": return { amount: 40n, to: addr(9), readyAt: state.readyAt };
    case "getSpokeConfig": return { active: state.active, halted: false };
    case "convertToAssets": return (args[0] as bigint) * 2n;
    case "previewRemoveByAssets": return args[1];
    case "previewAddByShares": return BigInt(String(args[1])) + state.rounding;
    default: throw new Error(functionName);
  }
});
const client = { getChainId: async () => state.chain, getBlockNumber: async () => 42n, getBlock: async () => ({ timestamp: state.now }), readContract: read } as unknown as PublicClient;
const sharesAbi = parseAbi(["function redeem(uint256,address,address) returns (uint256)"]);
const decode = (data: `0x${string}`) => decodeFunctionData({ abi: [...erc20Abi, ...umbrellaOperationsAbi, ...sharesAbi], data });
beforeEach(() => { Object.assign(state, initial); read.mockClear(); });

describe("Avana Umbrella operations", () => {
  it("funds the escrow through the Umbrella with an exact, cleared approval", async () => {
    const plan = await buildUmbrellaPlan(client, record, "fund", addr(9), 50n);
    expect(plan.transactions.map(c => decode(c.data).functionName)).toEqual(["approve", "approve", "fundDeficitOffset", "approve"]);
    expect(decode(plan.transactions[1]!.data).args).toEqual([record.umbrella, 50n]);
    expect(decode(plan.transactions[2]!.data).args).toEqual([record.hub, 1n, 50n]);
    expect(plan.transactions[3]?.cleanup).toBe(true);
    expect(read.mock.calls.every(([args]) => (args as unknown as { blockNumber: bigint }).blockNumber === 42n)).toBe(true);
  });
  it("rejects unfunded escrow funding", async () => {
    await expect(buildUmbrellaPlan(client, record, "fund", addr(9), 1001n)).rejects.toThrow("Insufficient");
  });
  it("rejects a wrong chain or mismatched Hub token before producing payable calls", async () => {
    state.chain = 1;
    await expect(buildUmbrellaPlan(client, record, "fund", addr(9), 1n)).rejects.toThrow("chain");
    state.chain = 31337; state.underlying = addr(10);
    await expect(buildUmbrellaPlan(client, record, "fund", addr(9), 1n)).rejects.toThrow("Hub asset");
  });
  it("allocates an increase only within the escrow, counting every covered Spoke once", async () => {
    state.otherOffset = 80n;
    await expect(buildUmbrellaPlan(client, record, "allocate", addr(9), 30n)).rejects.toThrow("exceed the funded escrow");
    const plan = await buildUmbrellaPlan(client, record, "allocate", addr(9), 20n);
    expect(decode(plan.transactions[0]!.data)).toEqual({ functionName: "setDeficitOffset", args: [record.hub, 1n, record.spoke, 20n] });
  });
  it("tells the operator a reduction waits for the notice", async () => {
    expect((await buildUmbrellaPlan(client, record, "allocate", addr(9), 10n)).note).toMatch("22 days");
  });
  it("needs the offset manager role to allocate or withdraw", async () => {
    state.role = false;
    await expect(buildUmbrellaPlan(client, record, "allocate", addr(9), 10n)).rejects.toThrow("role");
    await expect(buildUmbrellaPlan(client, record, "withdraw-request", addr(9), 10n)).rejects.toThrow("role");
  });
  it("settles permissionlessly when the offset or stakers owe a deficit", async () => {
    const plan = await buildUmbrellaPlan(client, record, "settle", addr(12), 0n);
    expect(decode(plan.transactions[0]!.data)).toEqual({ functionName: "settle", args: [record.hub, 1n, record.spoke] });
    state.pending = 100n;
    await expect(buildUmbrellaPlan(client, record, "settle", addr(12), 0n)).rejects.toThrow("No eligible");
  });
  it("settles only pending stake funds from the designated recipient", async () => {
    await expect(buildUmbrellaPlan(client, record, "settle-pending", record.offsetWallet, 100n)).rejects.toThrow("slash recipient");
    const plan = await buildUmbrellaPlan(client, record, "settle-pending", record.slashCollector, 100n);
    expect(plan.amount).toBe(10n);
    expect(plan.transactions.map(c => decode(c.data).functionName)).toEqual(["approve", "approve", "coverPendingDeficit", "approve"]);
  });
  it("redeems supply shares forwarded to the recipient before paying", async () => {
    state.shares = 5n; state.balance = 0n;
    const plan = await buildUmbrellaPlan(client, record, "settle-pending", record.slashCollector, 10n);
    expect(plan.transactions.map(c => decode(c.data).functionName)).toEqual(["redeem", "approve", "approve", "coverPendingDeficit", "approve"]);
    expect(plan.transactions[0]?.to).toBe(record.tokenizationSpoke);
  });
  it("requires explicit spending headroom for Hub rounding", async () => {
    state.rounding = 1n;
    await expect(buildUmbrellaPlan(client, record, "settle-pending", record.slashCollector, 10n)).rejects.toThrow("spending limit");
    expect((await buildUmbrellaPlan(client, record, "settle-pending", record.slashCollector, 11n)).assetsToPay).toBe(11n);
  });
  it("refuses settlement through a halted Umbrella", async () => {
    state.active = false;
    await expect(buildUmbrellaPlan(client, record, "settle-pending", record.slashCollector, 100n)).rejects.toThrow("inactive");
  });
  it("schedules an escrow withdrawal within the escrow and executes it only after the notice", async () => {
    await expect(buildUmbrellaPlan(client, record, "withdraw-request", addr(9), 101n)).rejects.toThrow("less than");
    const request = await buildUmbrellaPlan(client, record, "withdraw-request", addr(9), 40n, addr(13));
    expect(decode(request.transactions[0]!.data).args).toEqual([record.hub, 1n, 40n, addr(13)]);
    await expect(buildUmbrellaPlan(client, record, "withdraw-execute", addr(9), 0n)).rejects.toThrow("No escrow withdrawal");
    state.readyAt = 2000;
    await expect(buildUmbrellaPlan(client, record, "withdraw-execute", addr(9), 0n)).rejects.toThrow("notice");
    state.now = 2000n;
    expect((await buildUmbrellaPlan(client, record, "withdraw-execute", addr(9), 0n)).amount).toBe(40n);
  });
  it("rejects incomplete or zero-address deployment records", () => {
    expect(() => parseUmbrellaRecords({ ...record, offsetWallet: addr(0) })).toThrow("offsetWallet");
    expect(() => parseUmbrellaRecords({ ...record, tokenizationSpoke: undefined })).toThrow("tokenizationSpoke");
    expect(() => parseUmbrellaRecords({ ...record, version: "b973d4fa8aafb048ee9023ffc6ecfcf7c4773c75" })).toThrow("version");
  });
});
