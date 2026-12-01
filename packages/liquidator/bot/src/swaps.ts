// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The flash path's sale: each pool token that is not the debt asset sold along its route in one Universal Router
// `execute` call. A route is a list of Uniswap v3 and v4 hops; consecutive hops of one kind form a segment, the v3
// segments a `V3_SWAP_EXACT_IN` command over a packed path and the v4 segments a `V4_SWAP` command over a `PathKey[]`.
// The first segment pays from the FlashLiquidator through Permit2 with the amount the contract writes at
// `amountInOffset` once the liquidation has paid out; every later segment spends the router's own balance (the router's
// `CONTRACT_BALANCE` sentinel and `OPEN_DELTA` for the v4 swap), and every segment but the last leaves its output in
// the router. The minimum output is left to the contract's `minProfit`, set from a simulation of the whole transaction.

import { type Address, type Hex, concat, encodeAbiParameters, encodeFunctionData, encodePacked, maxUint256, numberToHex, zeroAddress } from "viem";
import { universalRouterAbi } from "./abis.ts";

/** One hop of a route, into `tokenOut`. */
export type Hop =
  | { readonly kind: "v3"; readonly tokenOut: Address; readonly fee: number }
  | { readonly kind: "v4"; readonly tokenOut: Address; readonly fee: number; readonly tickSpacing: number; readonly hooks: Address };

/** A route from `tokenIn` to the last hop's `tokenOut`. */
export interface Route {
  readonly tokenIn: Address;
  readonly hops: readonly Hop[];
}

/**
 * The v4-periphery `ExactInputParams` the configured Universal Router decodes: `periphery-1.0` is
 * `{currencyIn, path, amountIn, amountOutMinimum}` (v4-periphery 1.0, the Universal Router 2.0 deployments and the
 * local stand-in); `min-hop-price` adds `uint256[] minHopPriceX36` between `path` and `amountIn` (later v4-periphery).
 */
export type V4ExactInput = "periphery-1.0" | "min-hop-price";

export interface SwapCall {
  readonly tokenIn: Address;
  readonly target: Address;
  readonly data: Hex;
  readonly amountInOffset: bigint;
}

/** Universal Router commands. */
export const V3_SWAP_EXACT_IN = 0x00;
export const V4_SWAP = 0x10;
/** v4-periphery actions. */
export const SWAP_EXACT_IN = 0x07;
export const SETTLE = 0x0b;
export const SETTLE_ALL = 0x0c;
export const TAKE = 0x0e;
export const TAKE_ALL = 0x0f;
/** v4-periphery `ActionConstants`, which the Universal Router's v3 commands share. */
export const OPEN_DELTA = 0n;
export const CONTRACT_BALANCE = 1n << 255n;
export const MSG_SENDER: Address = "0x0000000000000000000000000000000000000001";
export const ADDRESS_THIS: Address = "0x0000000000000000000000000000000000000002";

/** Stands in for the amount while encoding, to find its offset; never sent. Fits the v4 `uint128 amountIn`. */
const AMOUNT_MARKER = BigInt(`0x${"a7".repeat(15)}5d`);

const pathKey = { type: "tuple[]", name: "path", components: [
  { type: "address", name: "intermediateCurrency" },
  { type: "uint24", name: "fee" },
  { type: "int24", name: "tickSpacing" },
  { type: "address", name: "hooks" },
  { type: "bytes", name: "hookData" },
] } as const;

const exactInput = {
  "periphery-1.0": [{ type: "tuple", components: [
    { type: "address", name: "currencyIn" }, pathKey, { type: "uint128", name: "amountIn" }, { type: "uint128", name: "amountOutMinimum" },
  ] }],
  "min-hop-price": [{ type: "tuple", components: [
    { type: "address", name: "currencyIn" }, pathKey, { type: "uint256[]", name: "minHopPriceX36" }, { type: "uint128", name: "amountIn" }, { type: "uint128", name: "amountOutMinimum" },
  ] }],
} as const;

type V3Hop = Extract<Hop, { kind: "v3" }>;
type V4Hop = Extract<Hop, { kind: "v4" }>;
type Segment = { tokenIn: Address; hops: Hop[] };

function segments(route: Route): Segment[] {
  const out: Segment[] = [];
  let tokenIn = route.tokenIn;
  for (const hop of route.hops) {
    const last = out[out.length - 1];
    if (last && last.hops[0]!.kind === hop.kind) last.hops.push(hop);
    else out.push({ tokenIn, hops: [hop] });
    tokenIn = hop.tokenOut;
  }
  return out;
}

function v3Input(s: Segment, first: boolean, last: boolean, amount: bigint): Hex {
  const types: string[] = ["address"];
  const values: unknown[] = [s.tokenIn];
  for (const h of s.hops as V3Hop[]) {
    types.push("uint24", "address");
    values.push(h.fee, h.tokenOut);
  }
  const path = encodePacked(types as never, values as never);
  return encodeAbiParameters(
    [{ type: "address" }, { type: "uint256" }, { type: "uint256" }, { type: "bytes" }, { type: "bool" }],
    [last ? MSG_SENDER : ADDRESS_THIS, first ? amount : CONTRACT_BALANCE, 0n, path, first],
  );
}

function v4Input(s: Segment, first: boolean, last: boolean, amount: bigint, version: V4ExactInput): Hex {
  const hops = s.hops as V4Hop[];
  const currencyOut = hops[hops.length - 1]!.tokenOut;
  const path = hops.map((h) => ({ intermediateCurrency: h.tokenOut, fee: h.fee, tickSpacing: h.tickSpacing, hooks: h.hooks, hookData: "0x" as Hex }));
  const amountIn = first ? amount : OPEN_DELTA;
  const swap = version === "periphery-1.0"
    ? encodeAbiParameters(exactInput[version], [{ currencyIn: s.tokenIn, path, amountIn, amountOutMinimum: 0n }])
    : encodeAbiParameters(exactInput[version], [{ currencyIn: s.tokenIn, path, minHopPriceX36: [], amountIn, amountOutMinimum: 0n }]);
  const pay = first
    ? [SETTLE_ALL, encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [s.tokenIn, maxUint256])]
    : [SETTLE, encodeAbiParameters([{ type: "address" }, { type: "uint256" }, { type: "bool" }], [s.tokenIn, CONTRACT_BALANCE, false])];
  const take = last
    ? [TAKE_ALL, encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [currencyOut, 0n])]
    : [TAKE, encodeAbiParameters([{ type: "address" }, { type: "address" }, { type: "uint256" }], [currencyOut, ADDRESS_THIS, OPEN_DELTA])];
  // A payer's swap runs before its settlement (the router settles the debt the swap opened); the router's own balance
  // is settled first, as a credit the swap's `OPEN_DELTA` spends.
  const steps = first ? [[SWAP_EXACT_IN, swap], pay, take] : [pay, [SWAP_EXACT_IN, swap], take];
  const actions = concat(steps.map(([a]) => numberToHex(a as number, { size: 1 })));
  return encodeAbiParameters([{ type: "bytes" }, { type: "bytes[]" }], [actions, steps.map(([, p]) => p as Hex)]);
}

function encodeRoute(route: Route, version: V4ExactInput, amount: bigint): Hex {
  const parts = segments(route);
  const commands = concat(parts.map((s) => numberToHex(s.hops[0]!.kind === "v3" ? V3_SWAP_EXACT_IN : V4_SWAP, { size: 1 })));
  const inputs = parts.map((s, i) => {
    const first = i === 0;
    const last = i === parts.length - 1;
    return s.hops[0]!.kind === "v3" ? v3Input(s, first, last, amount) : v4Input(s, first, last, amount, version);
  });
  // No deadline: the transaction is simulated just before it is sent and the profit floor bounds it.
  return encodeFunctionData({ abi: universalRouterAbi, functionName: "execute", args: [commands, inputs, maxUint256] });
}

/** Byte offset of the single 32-byte word holding `marker`, aligned to the calldata's argument words. */
function markerOffset(data: Hex, marker: bigint): bigint {
  const word = marker.toString(16).padStart(64, "0");
  const hex = data.slice(2);
  const found: number[] = [];
  for (let i = hex.indexOf(word); i !== -1; i = hex.indexOf(word, i + 1)) {
    if (i % 2 === 0 && (i / 2 - 4) % 32 === 0) found.push(i / 2);
  }
  if (found.length !== 1) throw new Error(`route calldata holds the amount ${found.length} times`);
  return BigInt(found[0]!);
}

/** One Universal Router call that sells all of `route.tokenIn` along `route`, the amount written by the contract. */
export function buildSwap(router: Address, route: Route, version: V4ExactInput): SwapCall {
  if (route.hops.length === 0) throw new Error("a route needs a hop");
  const amountInOffset = markerOffset(encodeRoute(route, version, AMOUNT_MARKER), AMOUNT_MARKER);
  return { tokenIn: route.tokenIn, target: router, data: encodeRoute(route, version, 0n), amountInOffset };
}

/**
 * One swap per pool token that is not the debt asset and has a route ending in the debt asset; a token without one
 * stays unsold and goes to the bot with the profit.
 */
export function buildSwaps(
  router: Address,
  version: V4ExactInput,
  debtAsset: Address,
  routes: ReadonlyMap<string, Route | null>,
  tokens: readonly Address[],
): SwapCall[] {
  const out: SwapCall[] = [];
  for (const token of tokens) {
    if (token.toLowerCase() === debtAsset.toLowerCase()) continue;
    const route = routes.get(token.toLowerCase());
    if (!route) continue;
    if (route.hops[route.hops.length - 1]!.tokenOut.toLowerCase() !== debtAsset.toLowerCase()) throw new Error(`route from ${token} does not end in ${debtAsset}`);
    out.push(buildSwap(router, route, version));
  }
  return out;
}

/** A hookless v4 hop. */
export function v4Hop(tokenOut: Address, fee: number, tickSpacing: number, hooks: Address = zeroAddress): Hop {
  return { kind: "v4", tokenOut, fee, tickSpacing, hooks };
}
