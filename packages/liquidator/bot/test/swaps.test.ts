// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The flash path's Universal Router calls: one `execute` per pool token, v3 and v4 segments, the amount the contract
// writes at `amountInOffset`, and both v4 `ExactInputParams` versions.

import { describe, expect, it } from "vitest";
import { type Hex, decodeAbiParameters, decodeFunctionData, getAddress, hexToBigInt, maxUint256, slice, zeroAddress } from "viem";
import { universalRouterAbi } from "../src/abis.ts";
import {
  ADDRESS_THIS,
  CONTRACT_BALANCE,
  MSG_SENDER,
  type Route,
  SETTLE,
  SETTLE_ALL,
  SWAP_EXACT_IN,
  TAKE,
  TAKE_ALL,
  V3_SWAP_EXACT_IN,
  V4_SWAP,
  buildSwap,
  buildSwaps,
  v4Hop,
} from "../src/swaps.ts";

const addr = (n: number) => getAddress(`0x${n.toString(16).padStart(40, "0")}`);
const ROUTER = addr(0xa6);
const USDC = addr(0xc0);
const USDT = addr(0xc2);
const GHO = addr(0xc4);
const WETH = addr(0xc1);
const CBBTC = addr(0xb7);
const WBTC = addr(0xb8);
const HOOK = addr(0x5080);

const pathKey = { type: "tuple[]", components: [
  { type: "address", name: "intermediateCurrency" }, { type: "uint24", name: "fee" }, { type: "int24", name: "tickSpacing" }, { type: "address", name: "hooks" }, { type: "bytes", name: "hookData" },
] } as const;
const exactInputV1 = [{ type: "tuple", components: [
  { type: "address", name: "currencyIn" }, { ...pathKey, name: "path" }, { type: "uint128", name: "amountIn" }, { type: "uint128", name: "amountOutMinimum" },
] }] as const;
const exactInputV2 = [{ type: "tuple", components: [
  { type: "address", name: "currencyIn" }, { ...pathKey, name: "path" }, { type: "uint256[]", name: "minHopPriceX36" }, { type: "uint128", name: "amountIn" }, { type: "uint128", name: "amountOutMinimum" },
] }] as const;

/** Writes `amount` where the FlashLiquidator would (SwapCalls), at the swap's offset. */
function patch(data: Hex, offset: bigint, amount: bigint): Hex {
  const o = Number(offset);
  return `0x${data.slice(2, 2 + o * 2)}${amount.toString(16).padStart(64, "0")}${data.slice(2 + (o + 32) * 2)}`;
}

function execute(data: Hex) {
  const { args } = decodeFunctionData({ abi: universalRouterAbi, data });
  const [commands, inputs, deadline] = args;
  return { commands: [...Buffer.from(commands.slice(2), "hex")], inputs, deadline };
}

function v4Actions(input: Hex) {
  const [actions, params] = decodeAbiParameters([{ type: "bytes" }, { type: "bytes[]" }], input);
  return { actions: [...Buffer.from(actions.slice(2), "hex")], params };
}

describe("Universal Router route encoding", () => {
  it("sells GHO-debt collateral over a two-hop v4 path through the GHO/USDC pool, paid through Permit2", () => {
    // USDT -> USDC (0.01%) -> GHO (the GHO/USDC v4 pool).
    const route: Route = { tokenIn: USDT, hops: [v4Hop(USDC, 100, 1), v4Hop(GHO, 100, 1)] };
    const swap = buildSwap(ROUTER, route, "periphery-1.0");
    expect(swap).toMatchObject({ tokenIn: USDT, target: ROUTER });
    const patched = patch(swap.data, swap.amountInOffset, 1_234_567n);
    const { commands, inputs, deadline } = execute(patched);
    expect(commands).toEqual([V4_SWAP]);
    expect(deadline).toBe(maxUint256);
    const { actions, params } = v4Actions(inputs[0]!);
    expect(actions).toEqual([SWAP_EXACT_IN, SETTLE_ALL, TAKE_ALL]);
    const [p] = decodeAbiParameters(exactInputV1, params[0]!);
    expect(p).toEqual({
      currencyIn: USDT,
      path: [
        { intermediateCurrency: USDC, fee: 100, tickSpacing: 1, hooks: zeroAddress, hookData: "0x" },
        { intermediateCurrency: GHO, fee: 100, tickSpacing: 1, hooks: zeroAddress, hookData: "0x" },
      ],
      amountIn: 1_234_567n,
      amountOutMinimum: 0n,
    });
    expect(decodeAbiParameters([{ type: "address" }, { type: "uint256" }], params[1]!)).toEqual([USDT, maxUint256]);
    expect(decodeAbiParameters([{ type: "address" }, { type: "uint256" }], params[2]!)).toEqual([GHO, 0n]);
    // The unpatched call carries a zero amount at the offset.
    expect(hexToBigInt(slice(swap.data, Number(swap.amountInOffset), Number(swap.amountInOffset) + 32))).toBe(0n);
  });

  it("encodes the min-hop-price ExactInputParams with an empty per-hop bound", () => {
    const route: Route = { tokenIn: USDT, hops: [v4Hop(USDC, 100, 1), v4Hop(GHO, 100, 1)] };
    const swap = buildSwap(ROUTER, route, "min-hop-price");
    const { inputs } = execute(patch(swap.data, swap.amountInOffset, 42n));
    const [p] = decodeAbiParameters(exactInputV2, v4Actions(inputs[0]!).params[0]!);
    expect(p.minHopPriceX36).toEqual([]);
    expect(p.amountIn).toBe(42n);
    expect(p.path).toHaveLength(2);
  });

  it("chains a v3 segment into a v4 segment through the router's own balance", () => {
    // WETH -> USDC on v3 (0.05%), then USDC -> GHO on v4.
    const route: Route = { tokenIn: WETH, hops: [{ kind: "v3", tokenOut: USDC, fee: 500 }, v4Hop(GHO, 100, 1)] };
    const swap = buildSwap(ROUTER, route, "periphery-1.0");
    const { commands, inputs } = execute(patch(swap.data, swap.amountInOffset, 7n * 10n ** 18n));
    expect(commands).toEqual([V3_SWAP_EXACT_IN, V4_SWAP]);
    const [recipient, amountIn, minOut, path, payerIsUser] = decodeAbiParameters(
      [{ type: "address" }, { type: "uint256" }, { type: "uint256" }, { type: "bytes" }, { type: "bool" }],
      inputs[0]!,
    );
    expect([recipient, amountIn, minOut, payerIsUser]).toEqual([ADDRESS_THIS, 7n * 10n ** 18n, 0n, true]);
    expect(path.toLowerCase()).toBe(`0x${WETH.slice(2)}0001f4${USDC.slice(2)}`.toLowerCase());
    const { actions, params } = v4Actions(inputs[1]!);
    expect(actions).toEqual([SETTLE, SWAP_EXACT_IN, TAKE_ALL]);
    expect(decodeAbiParameters([{ type: "address" }, { type: "uint256" }, { type: "bool" }], params[0]!)).toEqual([USDC, CONTRACT_BALANCE, false]);
    const [p] = decodeAbiParameters(exactInputV1, params[1]!);
    expect(p).toMatchObject({ currencyIn: USDC, amountIn: 0n });
  });

  it("chains a v4 segment into a v3 segment, taking the v4 output to the router", () => {
    const route: Route = { tokenIn: CBBTC, hops: [v4Hop(WBTC, 100, 1, HOOK), { kind: "v3", tokenOut: USDC, fee: 3000 }] };
    const swap = buildSwap(ROUTER, route, "periphery-1.0");
    const { commands, inputs } = execute(patch(swap.data, swap.amountInOffset, 5n));
    expect(commands).toEqual([V4_SWAP, V3_SWAP_EXACT_IN]);
    const { actions, params } = v4Actions(inputs[0]!);
    expect(actions).toEqual([SWAP_EXACT_IN, SETTLE_ALL, TAKE]);
    expect(decodeAbiParameters(exactInputV1, params[0]!)[0].path[0]!.hooks).toBe(HOOK);
    expect(decodeAbiParameters([{ type: "address" }, { type: "address" }, { type: "uint256" }], params[2]!)).toEqual([WBTC, ADDRESS_THIS, 0n]);
    const [recipient, amountIn, , , payerIsUser] = decodeAbiParameters(
      [{ type: "address" }, { type: "uint256" }, { type: "uint256" }, { type: "bytes" }, { type: "bool" }],
      inputs[1]!,
    );
    expect([recipient, amountIn, payerIsUser]).toEqual([MSG_SENDER, CONTRACT_BALANCE, false]);
  });

  it("puts the offset on a 32-byte argument word after the selector", () => {
    for (const route of [
      { tokenIn: USDT, hops: [v4Hop(GHO, 100, 1)] },
      { tokenIn: WETH, hops: [{ kind: "v3" as const, tokenOut: USDC, fee: 500 }] },
    ]) {
      const s = buildSwap(ROUTER, route, "periphery-1.0");
      expect((s.amountInOffset - 4n) % 32n).toBe(0n);
      expect(s.amountInOffset + 32n <= BigInt((s.data.length - 2) / 2)).toBe(true);
    }
  });
});

describe("buildSwaps", () => {
  const routes = new Map<string, Route | null>([
    [WETH.toLowerCase(), { tokenIn: WETH, hops: [{ kind: "v3", tokenOut: USDC, fee: 500 }] }],
    [USDT.toLowerCase(), null],
  ]);

  it("sells each pool token that is not the debt asset and has a route", () => {
    const swaps = buildSwaps(ROUTER, "periphery-1.0", USDC, routes, [WETH, USDC, USDT]);
    expect(swaps.map((s) => s.tokenIn)).toEqual([WETH]);
  });

  it("refuses a route that does not end in the debt asset", () => {
    expect(() => buildSwaps(ROUTER, "periphery-1.0", GHO, routes, [WETH])).toThrow(/does not end in/);
  });

  it("refuses an empty route", () => {
    expect(() => buildSwap(ROUTER, { tokenIn: WETH, hops: [] }, "periphery-1.0")).toThrow(/needs a hop/);
  });
});
