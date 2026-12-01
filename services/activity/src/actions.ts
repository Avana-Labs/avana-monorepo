// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The actions the activity wallets take, each a real transaction through the contracts the app uses:
// - Lend: supply and withdraw through the AvanaActionRouter (the router approved as the wallet's position manager on
//   the Lend Spoke by `setUserPositionManager`, tokens pulled by allowance, the 10 bps front-end fee in the same call).
// - Borrow: an LP position minted on the market's band (Uniswap v3, Slipstream or Uniswap v4), pledged, borrowed
//   against and partly repaid through the AvanaBorrowRouter.
// - Loop: one LoopExecutor step through the borrow router on a LoopHook market, borrowing a debt reserve that is one of
//   the pool's tokens (the single-pool path): part of the loan swapped into the other token, both added to the NFT.
// - Swap: an exact-input single-pool swap on a LoopHook pool through the LoopExecutor's Universal Router (V4_SWAP with
//   SWAP_EXACT_IN_SINGLE, SETTLE_ALL, TAKE_ALL, paid through Permit2); volatile pools are traded toward the oracle
//   price, stable pools take noise and, every sixth round, one push off peg that the next rounds bring back.
// - Umbrella: a small stake of the hub asset through the action router.

import { type Address, type Hex, encodeAbiParameters, encodePacked, maxUint256, parseAbi, parseEventLogs, toHex, zeroAddress } from "viem";
import { avanaActionRouterAbi, avanaBorrowRouterAbi, aaveV4SpokeAbi } from "@avana/protocol/abis";
import { type Actor, type Chain, errorName } from "./chain.ts";
import { type Deployment, ERC20, type LendReserve, type LoopPool, type Market, type Token, V4_VAULT, amountForUsd, v4PoolState } from "./deployment.ts";
import type { Funding } from "./funding.ts";

const NFT = parseAbi([
  "function approve(address to, uint256 tokenId)",
  "event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)",
]);
const UNI_NPM = parseAbi([
  "struct MintParams { address token0; address token1; uint24 fee; int24 tickLower; int24 tickUpper; uint256 amount0Desired; uint256 amount1Desired; uint256 amount0Min; uint256 amount1Min; address recipient; uint256 deadline; }",
  "function mint(MintParams params) payable returns (uint256 tokenId, uint128 liquidity, uint256 amount0, uint256 amount1)",
]);
const SLIP_NPM = parseAbi([
  "struct MintParams { address token0; address token1; int24 tickSpacing; int24 tickLower; int24 tickUpper; uint256 amount0Desired; uint256 amount1Desired; uint256 amount0Min; uint256 amount1Min; address recipient; uint256 deadline; uint160 sqrtPriceX96; }",
  "function mint(MintParams params) payable returns (uint256 tokenId, uint128 liquidity, uint256 amount0, uint256 amount1)",
]);
const V3_POOL = parseAbi(["function fee() view returns (uint24)", "function tickSpacing() view returns (int24)", "function factory() view returns (address)"]);
const V3_VAULT = parseAbi(["function NFPM() view returns (address)"]);
const SLIP_VAULT = parseAbi(["function generationCount() view returns (uint8)", "function generation(uint8 index) view returns (address npm, address factory)"]);
const PERMIT2 = parseAbi([
  "function approve(address token, address spender, uint160 amount, uint48 expiration)",
  "function allowance(address owner, address token, address spender) view returns (uint160 amount, uint48 expiration, uint48 nonce)",
]);
const V4_POSM = parseAbi(["function modifyLiquidities(bytes unlockData, uint256 deadline) payable"]);
const UR = parseAbi(["function execute(bytes commands, bytes[] inputs, uint256 deadline) payable"]);
const SPOKE_MANAGER = parseAbi([
  "function isPositionManager(address user, address positionManager) view returns (bool)",
  "function setUserPositionManager(address positionManager, bool approve)",
]);
const ROUTER_FEE = parseAbi(["function feeRecipient() view returns (address)"]);

/** v4-periphery `Actions` and `ActionConstants.MSG_SENDER`; Universal Router command V4_SWAP. */
const V4_MINT_POSITION = 0x02;
const V4_SETTLE_PAIR = 0x0d;
const V4_SWEEP = 0x14;
const V4_SWAP_EXACT_IN_SINGLE = 0x06;
const V4_SETTLE_ALL = 0x0c;
const V4_TAKE_ALL = 0x0f;
const UR_V4_SWAP = "0x10";
const MSG_SENDER = "0x0000000000000000000000000000000000000001";
const MIN_SQRT_PRICE = 4295128739n;
const MAX_SQRT_PRICE = 1461446703485210103287273052203988822378723970342n;
const MAX160 = (1n << 160n) - 1n;
const MAX48 = (1n << 48n) - 1n;
const Q96 = 1n << 96n;
/** The app's front-end fee: 10 bps of the action's basis (the routers cap it at 25). */
const FEE_BPS = 10n;

const EMPTY_PULL = { permit2: { permitted: [], nonce: 0n, deadline: 0n }, signature: "0x" as Hex, permits: [] };
const NO_MANAGER_APPROVAL = { nonce: 0n, deadline: 0n, signature: "0x" as Hex };
const NO_NFT_PERMIT = { manager: zeroAddress, deadline: 0n, nonce: 0n, signature: "0x" as Hex };
const KEY_TUPLE = { type: "tuple", components: [{ type: "address" }, { type: "address" }, { type: "uint24" }, { type: "int24" }, { type: "address" }] } as const;

const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const rand = (a: number, b: number) => a + Math.random() * (b - a);

/** √(1.0001^tick) in Q64.96, floating point (relative error near 1e-15; callers keep a margin). */
function sqrtAtTick(tick: number): bigint {
  return BigInt(Math.floor(Math.sqrt(Math.pow(1.0001, tick)) * 2 ** 96));
}

/** The most liquidity `a0` and `a1` buy on [lower, upper] at `sqrtP` (Q64.96), as `LiquidityAmounts` computes it. */
export function v4Liquidity(sqrtP: bigint, lower: number, upper: number, a0: bigint, a1: bigint): bigint {
  const sa = sqrtAtTick(lower);
  const sb = sqrtAtTick(upper);
  const for0 = (lo: bigint) => (a0 * ((lo * sb) / Q96)) / (sb - lo);
  const for1 = (hi: bigint) => (a1 * Q96) / (hi - sa);
  if (sqrtP <= sa) return for0(sa);
  if (sqrtP >= sb) return for1(sb);
  const l0 = for0(sqrtP);
  const l1 = for1(sqrtP);
  return l0 < l1 ? l0 : l1;
}

/**
 * The share of a position's value held in token1 at the pool price, on [lower, upper]: what a loop step swaps of a
 * token0 loan into token1 (one minus it for a token1 loan).
 */
export function token1Share(sqrtPriceX96: bigint, lower: number, upper: number): number {
  const sp = Number(sqrtPriceX96) / 2 ** 96;
  const sa = Math.sqrt(Math.pow(1.0001, lower));
  const sb = Math.sqrt(Math.pow(1.0001, upper));
  const s = Math.min(Math.max(sp, sa), sb);
  const amount0 = 1 / s - 1 / sb;
  const amount1 = s - sa;
  const value0 = amount0 * sp * sp;
  return value0 + amount1 === 0 ? 0.5 : amount1 / (value0 + amount1);
}

/** Exact input that moves a v4 pool's price by about `f` (a fraction) in direction `zeroForOne`, in raw input units. */
function amountFor(liquidity: bigint, sqrtPriceX96: bigint, zeroForOne: boolean, f: number): bigint {
  const L = Number(liquidity);
  const s = Number(sqrtPriceX96) / 2 ** 96;
  const raw = zeroForOne ? (L * f) / (2 * s) : (L * s * f) / 2;
  return BigInt(Math.max(1, Math.floor(raw)));
}

export interface Position {
  readonly tokenId: bigint;
  readonly key: Hex;
}

export interface OpenAccount {
  readonly wallet: Actor;
  readonly market: Market;
  readonly reserveId: bigint;
  readonly debtAsset: Address;
}

export class Actions {
  private feeRecipient: Address | null = null;
  private readonly approved = new Set<string>();
  readonly accounts: OpenAccount[] = [];
  done = 0;
  failed = 0;
  /** Checked before every action: a reason to send nothing (the kill switch, the gas budget), or null. */
  gate: () => string | null = () => null;

  constructor(
    readonly chain: Chain,
    readonly d: Deployment,
    readonly funding: Funding,
    readonly log: (message: string, fields?: Record<string, unknown>) => void,
  ) {}

  token(a: Address): Token {
    const t = this.d.tokens.get(a.toLowerCase());
    if (!t) throw new Error(`unknown token ${a}`);
    return t;
  }

  /** The 10 bps front-end fee of `basis`, or zero while the RiskModule names no fee recipient. */
  private async fee(basis: bigint): Promise<bigint> {
    this.feeRecipient ??= await this.chain.read<Address>(this.d.borrowRouter, ROUTER_FEE, "feeRecipient");
    return eq(this.feeRecipient, zeroAddress) ? 0n : (basis * FEE_BPS) / 10_000n;
  }

  private async deadline(seconds = 3600n): Promise<bigint> {
    return (await this.chain.now()) + seconds;
  }

  /** Approves `spender` for `token` without limit, once per wallet, token and spender. */
  private async allow(w: Actor, token: Address, spender: Address, amount: bigint): Promise<void> {
    const k = `${w.address}:${token}:${spender}`.toLowerCase();
    if (this.approved.has(k)) return;
    if ((await this.chain.read<bigint>(token, ERC20, "allowance", [w.address, spender])) < amount) {
      await this.chain.send(`approve ${this.token(token).symbol}`, w, { address: token, abi: ERC20, functionName: "approve", args: [spender, maxUint256] });
    }
    this.approved.add(k);
  }

  private async allowPermit2(w: Actor, token: Address, spender: Address): Promise<void> {
    await this.allow(w, token, this.d.permit2, 1n << 200n);
    const [amount, expiration] = await this.chain.read<readonly [bigint, number]>(this.d.permit2, PERMIT2, "allowance", [w.address, token, spender]);
    if (amount < 1n << 150n || BigInt(expiration) < (await this.chain.now()) + 86_400n) {
      await this.chain.send(`Permit2 approve ${this.token(token).symbol}`, w, { address: this.d.permit2, abi: PERMIT2, functionName: "approve", args: [token, spender, MAX160, Number(MAX48)] });
    }
  }

  /** Funds `w` with `amount` of `token` (and gas); throws when it cannot. */
  private async fund(w: Actor, token: Address, amount: bigint): Promise<void> {
    if (!(await this.funding.gas(w.address))) throw new Error("wallet low on gas");
    if (amount > 0n && !(await this.funding.token(this.token(token), w.address, amount))) throw new Error(`could not fund ${this.token(token).symbol}`);
  }

  /** Runs one action, logging its outcome; a failure is counted and never stops the round. */
  async attempt(name: string, fields: Record<string, unknown>, body: () => Promise<Record<string, unknown> | void>): Promise<boolean> {
    const stop = this.gate();
    if (stop) {
      this.log("action skipped", { action: name, reason: stop });
      return false;
    }
    try {
      const out = await body();
      this.done++;
      this.log("action", { action: name, ok: true, ...fields, ...(out ?? {}) });
      return true;
    } catch (e) {
      this.failed++;
      this.chain.failures.push(`${name} ${JSON.stringify(fields)}: ${errorName(e)}`);
      this.log("action", { action: name, ok: false, ...fields, error: errorName(e) });
      return false;
    }
  }

  // ─── Lend ───

  /** Supplies `usd` of the reserve's token through the action router, then withdraws `withdrawShare` of it. */
  async lend(w: Actor, r: LendReserve, usd: number, withdrawShare = 0.5): Promise<Record<string, unknown>> {
    const t = this.token(r.underlying);
    const amount = amountForUsd(t, usd);
    if (amount === 0n) throw new Error(`no price for ${t.symbol}`);
    const supplyFee = await this.fee(amount);
    await this.fund(w, r.underlying, amount + supplyFee);
    const router = this.d.actionRouter;
    if (!(await this.chain.read<boolean>(r.spoke, SPOKE_MANAGER, "isPositionManager", [w.address, router]))) {
      await this.chain.send("approve the action router on the Lend Spoke", w, { address: r.spoke, abi: SPOKE_MANAGER, functionName: "setUserPositionManager", args: [router, true] });
    }
    await this.allow(w, r.underlying, router, amount + supplyFee);
    const s = await this.chain.send("lend supply", w, { address: router, abi: avanaActionRouterAbi, functionName: "supply", args: [r.spoke, r.reserveId, amount, supplyFee, NO_MANAGER_APPROVAL, EMPTY_PULL] });
    const out: Record<string, unknown> = { token: t.symbol, supplied: amount, supplyTx: s.receipt.transactionHash };
    const back = (amount * BigInt(Math.round(withdrawShare * 1000))) / 1000n;
    if (back > 0n) {
      const wd = await this.chain.send("lend withdraw", w, { address: router, abi: avanaActionRouterAbi, functionName: "withdraw", args: [r.spoke, r.reserveId, back, await this.fee(back), NO_MANAGER_APPROVAL] });
      out.withdrawn = back;
      out.withdrawTx = wd.receipt.transactionHash;
    }
    return out;
  }

  // ─── Positions ───

  private mintedTokenId(logs: readonly { address: Address; topics: readonly Hex[]; data: Hex }[], npm: Address, owner: Address): bigint {
    const l = parseEventLogs({ abi: NFT, logs: logs as never, eventName: "Transfer" }).find((x) => eq(x.address, npm) && BigInt(x.args.from) === 0n && eq(x.args.to, owner));
    if (!l) throw new Error(`no mint Transfer to ${owner}`);
    return l.args.tokenId;
  }

  /** Mints a position on the market's band worth about `usd` of each token and approves the LPVault for it. */
  async mintPosition(w: Actor, m: Market, usd: number): Promise<Position> {
    const [t0, t1] = [this.token(m.tokens[0]), this.token(m.tokens[1])];
    const a0 = amountForUsd(t0, usd);
    const a1 = amountForUsd(t1, usd);
    if (a0 === 0n || a1 === 0n) throw new Error(`no price for ${t0.symbol} or ${t1.symbol}`);
    await this.fund(w, t0.address, a0);
    await this.fund(w, t1.address, a1);
    const lpVault = m.integration.lpVault.address;
    let npm: Address;
    let tokenId: bigint;
    let key: Hex;
    if (m.integration.kind === "uniswap-v4") {
      npm = await this.chain.read<Address>(lpVault, V4_VAULT, "POSITION_MANAGER");
      tokenId = await this.mintV4(w, m, npm, a0, a1);
      key = toHex(tokenId, { size: 32 });
    } else {
      const pool = `0x${m.pool.slice(-40)}` as Address;
      const slip = m.integration.kind === "slipstream";
      let generation = 0;
      if (slip) {
        const factory = await this.chain.read<Address>(pool, V3_POOL, "factory");
        const count = Number(await this.chain.read<number>(lpVault, SLIP_VAULT, "generationCount"));
        npm = zeroAddress;
        for (let g = 0; g < count; g++) {
          const [n, f] = await this.chain.read<readonly [Address, Address]>(lpVault, SLIP_VAULT, "generation", [g]);
          if (eq(f, factory)) [npm, generation] = [n, g];
        }
        if (npm === zeroAddress) throw new Error(`no Slipstream generation for the factory of ${m.name}`);
      } else if (m.integration.kind === "uniswap-v3") {
        npm = await this.chain.read<Address>(lpVault, V3_VAULT, "NFPM");
      } else throw new Error(`${m.integration.kind} positions are not minted by this tool`);
      await this.allow(w, t0.address, npm, a0);
      await this.allow(w, t1.address, npm, a1);
      const base = { token0: t0.address, token1: t1.address, tickLower: m.bandLower, tickUpper: m.bandUpper, amount0Desired: a0, amount1Desired: a1, amount0Min: 0n, amount1Min: 0n, recipient: w.address, deadline: await this.deadline() };
      const r = slip
        ? await this.chain.send("Slipstream mint", w, { address: npm, abi: SLIP_NPM, functionName: "mint", args: [{ ...base, tickSpacing: Number(await this.chain.read<number>(pool, V3_POOL, "tickSpacing")), sqrtPriceX96: 0n }] })
        : await this.chain.send("Uniswap v3 mint", w, { address: npm, abi: UNI_NPM, functionName: "mint", args: [{ ...base, fee: Number(await this.chain.read<number>(pool, V3_POOL, "fee")) }] });
      tokenId = this.mintedTokenId(r.receipt.logs, npm, w.address);
      key = toHex(slip ? (BigInt(generation) << 248n) | tokenId : tokenId, { size: 32 });
    }
    await this.chain.send("approve the LPVault", w, { address: npm, abi: NFT, functionName: "approve", args: [lpVault, tokenId] });
    return { tokenId, key };
  }

  /** Uniswap v4: MINT_POSITION and SETTLE_PAIR through the PositionManager (SWEEP of the ether left for a native pool). */
  private async mintV4(w: Actor, m: Market, posm: Address, a0: bigint, a1: bigint): Promise<bigint> {
    const k = m.v4Key!;
    if (!this.d.poolManager) throw new Error("the manifest names no Uniswap v4 PoolManager");
    const native = eq(k.currency0, zeroAddress);
    for (const c of native ? [k.currency1] : [k.currency0, k.currency1]) await this.allowPermit2(w, c, posm);
    const { sqrtPriceX96 } = await v4PoolState(this.chain, this.d.poolManager, m.pool);
    const liquidity = (v4Liquidity(sqrtPriceX96, m.bandLower, m.bandUpper, a0, a1) * 98n) / 100n;
    if (liquidity === 0n) throw new Error(`${m.name}: no liquidity for these amounts`);
    const mintParams = encodeAbiParameters(
      [KEY_TUPLE, { type: "int24" }, { type: "int24" }, { type: "uint256" }, { type: "uint128" }, { type: "uint128" }, { type: "address" }, { type: "bytes" }],
      [[k.currency0, k.currency1, k.fee, k.tickSpacing, k.hooks], m.bandLower, m.bandUpper, liquidity, a0, a1, w.address, "0x"],
    );
    const actions = [V4_MINT_POSITION, V4_SETTLE_PAIR];
    const params: Hex[] = [mintParams, encodeAbiParameters([{ type: "address" }, { type: "address" }], [k.currency0, k.currency1])];
    if (native) {
      actions.push(V4_SWEEP);
      params.push(encodeAbiParameters([{ type: "address" }, { type: "address" }], [zeroAddress, MSG_SENDER]));
    }
    const unlockData = encodeAbiParameters([{ type: "bytes" }, { type: "bytes[]" }], [encodePacked(actions.map(() => "uint8"), actions), params]);
    const r = await this.chain.send("Uniswap v4 mint", w, { address: posm, abi: V4_POSM, functionName: "modifyLiquidities", args: [unlockData, await this.deadline()], value: native ? a0 : undefined });
    return this.mintedTokenId(r.receipt.logs, posm, w.address);
  }

  /** Pledges a position through the borrow router; it must land in `m`. */
  async pledge(w: Actor, m: Market, p: Position, feeReserveId: bigint): Promise<Hex> {
    const r = await this.chain.send<readonly [bigint, bigint]>("pledge", w, {
      address: this.d.borrowRouter,
      abi: avanaBorrowRouterAbi,
      functionName: "pledge",
      args: [m.integration.aaveAdapter.address, p.key, NO_NFT_PERMIT, feeReserveId, 0n, EMPTY_PULL],
    });
    if (r.result[0] !== m.marketId) throw new Error(`the position went to market ${r.result[0]}, not ${m.marketId}`);
    return r.receipt.transactionHash;
  }

  // ─── Borrow ───

  /** Mints and pledges a position worth about 2 × `usd`, borrows a quarter of its credit and repays half the loan. */
  async openBorrow(w: Actor, m: Market, usd: number): Promise<Record<string, unknown>> {
    if (!m.debt) throw new Error(`no debt reserve on the Spoke of ${m.name}`);
    const p = await this.mintPosition(w, m, usd);
    const pledgeTx = await this.pledge(w, m, p, m.debt.reserveId);
    const account = { wallet: w, market: m, reserveId: m.debt.reserveId, debtAsset: m.debt.asset };
    this.accounts.push(account);
    const borrowed = await this.borrow(account, (2 * usd * m.ltvBps) / 10_000 / 4);
    const repaid = await this.repay(account, borrowed / 2n);
    return { market: m.name, kind: m.kind, tokenId: p.tokenId, pledgeTx, borrowed, repaid };
  }

  async borrow(a: OpenAccount, usd: number): Promise<bigint> {
    const amount = amountForUsd(this.token(a.debtAsset), usd);
    if (amount === 0n) throw new Error("no price for the debt asset");
    await this.fund(a.wallet, a.debtAsset, 0n);
    await this.chain.send("borrow", a.wallet, {
      address: this.d.borrowRouter,
      abi: avanaBorrowRouterAbi,
      functionName: "borrow",
      args: [a.market.integration.aaveAdapter.address, a.market.marketId, a.reserveId, amount, await this.fee(amount)],
    });
    return amount;
  }

  async repay(a: OpenAccount, amount: bigint): Promise<bigint> {
    const fee = await this.fee(amount);
    await this.fund(a.wallet, a.debtAsset, amount + fee);
    await this.allow(a.wallet, a.debtAsset, this.d.borrowRouter, amount + fee);
    await this.chain.send("repay", a.wallet, {
      address: this.d.borrowRouter,
      abi: avanaBorrowRouterAbi,
      functionName: "repay",
      args: [a.market.integration.aaveAdapter.address, a.market.marketId, a.reserveId, amount, fee, EMPTY_PULL],
    });
    return amount;
  }

  /** The account's debt of its reserve. */
  async debtOf(a: OpenAccount): Promise<bigint> {
    const proxy = await this.chain.read<Address>(a.market.integration.aaveAdapter.address, parseAbi(["function accountOf(address wallet, uint256 marketId) view returns (address)"]), "accountOf", [a.wallet.address, a.market.marketId]);
    return this.chain.read<bigint>(a.market.spoke, aaveV4SpokeAbi, "getUserTotalDebt", [a.reserveId, proxy]);
  }

  // ─── Loop ───

  /** The LoopHook pool of a market, when it is one. */
  loopPoolOf(m: Market): LoopPool | undefined {
    return this.d.loopPools.find((p) => eq(p.poolId, m.pool));
  }

  /** Mints and pledges a position on a LoopHook market, then runs one single-pool loop step worth about `usd`. */
  async loop(w: Actor, m: Market, usd: number): Promise<Record<string, unknown>> {
    const pool = this.loopPoolOf(m);
    if (!pool || !this.d.poolManager) throw new Error(`${m.name} is not a LoopHook market`);
    const reserve = this.d.manifest.debtReserves.find((r) => eq(r.spoke, m.spoke) && (eq(r.asset, pool.key.currency0) || eq(r.asset, pool.key.currency1)));
    if (!reserve) throw new Error(`no debt reserve of ${m.name}'s Spoke is a pool token (a routed loop needs quoted multi-hop paths)`);
    const p = await this.mintPosition(w, m, usd);
    await this.pledge(w, m, p, reserve.debtReserveId);
    const debtToken = this.token(reserve.asset);
    const borrowAmount = amountForUsd(debtToken, usd * 0.4);
    const { sqrtPriceX96 } = await v4PoolState(this.chain, this.d.poolManager, m.pool);
    const debtIs0 = eq(reserve.asset, pool.key.currency0);
    const share1 = token1Share(sqrtPriceX96, m.bandLower, m.bandUpper);
    const swapShare = debtIs0 ? share1 : 1 - share1;
    // A little under the exact share: what the pool does not take is repaid at once.
    const swapAmount = (borrowAmount * BigInt(Math.floor(swapShare * 9_800))) / 10_000n;
    const swaps = swapAmount > 0n;
    // Selling token0 moves the price down; selling token1 moves it up. The limit only bounds that direction.
    const limit = !swaps ? 0n : debtIs0 ? MIN_SQRT_PRICE + 1n : MAX_SQRT_PRICE - 1n;
    const account = { wallet: w, market: m, reserveId: reserve.debtReserveId, debtAsset: reserve.asset };
    const debtBefore = await this.debtOf(account);
    const fee = await this.fee(borrowAmount);
    await this.fund(w, reserve.asset, fee);
    if (fee > 0n) await this.allow(w, reserve.asset, this.d.borrowRouter, fee);
    const step = { borrowAmount, swapAmount, minSwapOut: swaps ? 1n : 0n, sqrtPriceLimitX96: limit, minLiquidityAdded: 1n, legs: [] };
    const limits = { maxFinalDebt: debtBefore + borrowAmount + borrowAmount / 10n + 1n, minHealthFactor: 10n ** 18n, minTotalLiquidityAdded: 1n, deadline: Number(await this.deadline()) };
    const r = await this.chain.send("loop", w, {
      address: this.d.borrowRouter,
      abi: avanaBorrowRouterAbi,
      functionName: "loop",
      args: [m.integration.aaveAdapter.address, { positionKey: p.key, hook: pool.key.hooks, marketId: m.marketId, reserveId: reserve.debtReserveId }, [step], limits, fee, EMPTY_PULL],
    });
    this.accounts.push(account);
    return { market: m.name, kind: m.kind, tokenId: p.tokenId, borrowed: borrowAmount, swapped: swapAmount, loopTx: r.receipt.transactionHash };
  }

  // ─── Swaps on LoopHook pools ───

  /** One trade on a LoopHook pool, chosen from the pool's distance to the oracle price and the round number. */
  async tradeLoopPool(w: Actor, p: LoopPool, round: number): Promise<Record<string, unknown>> {
    if (!this.d.poolManager) throw new Error("the manifest names no Uniswap v4 PoolManager");
    const s = await v4PoolState(this.chain, this.d.poolManager, p.poolId);
    if (s.liquidity === 0n) throw new Error("no active liquidity");
    const [t0, t1] = [this.token(p.key.currency0), this.token(p.key.currency1)];
    const sp = Number(s.sqrtPriceX96) / 2 ** 96;
    const ref = t0.usd8 && t1.usd8 ? (Number(t0.usd8) / Number(t1.usd8)) * 10 ** (t1.decimals - t0.decimals) : sp * sp;
    const deviation = (sp * sp) / ref - 1;
    let zeroForOne: boolean;
    let f: number;
    let why: string;
    if (p.stable) {
      const phase = round % 6;
      if (Math.abs(deviation) > 0.006 || ((phase === 3 || phase === 4) && Math.abs(deviation) > 0.00005)) {
        [zeroForOne, f, why] = [deviation > 0, phase === 3 ? Math.abs(deviation) / 2 : Math.abs(deviation), "restore peg"];
      } else if (phase === 2) {
        const down = Math.floor(round / 6) % 2 === 0;
        [zeroForOne, f, why] = [down, 0.004, "push off peg"];
      } else [zeroForOne, f, why] = [Math.random() < 0.5, rand(0.00005, 0.0003), "noise"];
    } else if (Math.abs(deviation) > 0.0015) {
      [zeroForOne, f, why] = [deviation > 0, Math.min(Math.abs(deviation), 0.01), "toward the oracle"];
    } else [zeroForOne, f, why] = [Math.random() < 0.5, rand(0.0003, 0.0015), "flow"];
    const amountIn = amountFor(s.liquidity, s.sqrtPriceX96, zeroForOne, f);
    const [tokenIn, tokenOut] = zeroForOne ? [t0, t1] : [t1, t0];
    await this.fund(w, tokenIn.address, amountIn);
    await this.allowPermit2(w, tokenIn.address, p.universalRouter);
    const swapParams = encodeAbiParameters(
      [{ type: "tuple", components: [KEY_TUPLE, { type: "bool" }, { type: "uint128" }, { type: "uint128" }, { type: "bytes" }] }],
      [[[p.key.currency0, p.key.currency1, p.key.fee, p.key.tickSpacing, p.key.hooks], zeroForOne, amountIn, 0n, "0x"]],
    );
    const input = encodeAbiParameters(
      [{ type: "bytes" }, { type: "bytes[]" }],
      [
        encodePacked(["uint8", "uint8", "uint8"], [V4_SWAP_EXACT_IN_SINGLE, V4_SETTLE_ALL, V4_TAKE_ALL]),
        [swapParams, encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [tokenIn.address, amountIn]), encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [tokenOut.address, 0n])],
      ],
    );
    const r = await this.chain.send("swap", w, { address: p.universalRouter, abi: UR, functionName: "execute", args: [UR_V4_SWAP, [input], await this.deadline()] });
    return { pool: p.name, why, tokenIn: tokenIn.symbol, amountIn, deviation: Number((deviation * 100).toFixed(4)), swapTx: r.receipt.transactionHash };
  }

  // ─── Umbrella ───

  /** Stakes `usd` of the stake token's hub asset through the action router. */
  async stake(w: Actor, stakeToken: Address, usd: number): Promise<Record<string, unknown>> {
    const ASSET = parseAbi(["function asset() view returns (address)"]);
    const inner = await this.chain.read<Address>(stakeToken, ASSET, "asset");
    const hubAsset = await this.chain.read<Address>(inner, ASSET, "asset").catch(() => inner);
    const t = this.token(hubAsset);
    const amount = amountForUsd(t, usd);
    if (amount === 0n) throw new Error(`no price for ${t.symbol}`);
    const fee = await this.fee(amount);
    await this.fund(w, hubAsset, amount + fee);
    await this.allow(w, hubAsset, this.d.actionRouter, amount + fee);
    const r = await this.chain.send("umbrella stake", w, { address: this.d.actionRouter, abi: avanaActionRouterAbi, functionName: "stake", args: [stakeToken, false, amount, fee, EMPTY_PULL] });
    return { stakeToken, token: t.symbol, amount, stakeTx: r.receipt.transactionHash };
  }
}
