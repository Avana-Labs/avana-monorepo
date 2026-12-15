// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The bot's settings, from the environment. The signer is an encrypted Foundry keystore (`cast wallet new` or
// `cast wallet import`) and the file holding its password, or a prompt for it; a private key, mnemonic or password
// value in the environment is refused, so none can sit in a .env file, a CI variable or a command line.

import { type Address, getAddress, isAddress } from "viem";
import { type CowSettings, cowApiUrl } from "./cow.ts";
import { parseRoutes } from "./routes.ts";
import type { Route, V4ExactInput } from "./swaps.ts";

export interface Config {
  readonly rpcUrl: string;
  readonly chainId: number;
  readonly adapter: Address;
  readonly liquidationModule: Address;
  /** The FlashLiquidator; without it the bot liquidates only with its own funds. */
  readonly flashLiquidator?: Address;
  /** The Universal Router the flash path sells through. */
  readonly universalRouter?: Address;
  /** The v4 `ExactInputParams` that router decodes; set with the router. */
  readonly v4ExactInput?: V4ExactInput;
  /** Routes set for a token pair, used before any found by the V4Quoter. */
  readonly swapRoutes: readonly Route[];
  /** The V4Quoter that finds a route no setting gives; without it, a token with no set route is not sold. */
  readonly v4Quoter?: Address;
  /** Tokens a found route may pass through, beyond the market's tokens and the Spoke's debt assets. */
  readonly routeConnectors: readonly Address[];
  /** CoW inventory sales after a direct liquidation; off when unset. */
  readonly cow?: CowSettings;
  /** Debt reserves to check on every Spoke. */
  readonly debtReserves: readonly bigint[];
  /** Debt reserves per Spoke (lower-case address); a Spoke listed here is checked for these instead of `debtReserves`. */
  readonly spokeDebtReserves?: ReadonlyMap<string, readonly bigint[]>;
  readonly fromBlock: bigint;
  readonly pollMs: number;
  /** Most debt asset the bot adds to a flash liquidation that sells at a loss (committed operator). */
  readonly maxTopUp: bigint;
  /** Share of the simulated profit the sent transaction may lose to price moves, in basis points. */
  readonly profitSlippageBps: bigint;
  readonly keystore: string;
  /** File holding the keystore password; without it the bot prompts on its terminal. */
  readonly passwordFile?: string;
}

const FORBIDDEN = /(PRIVATE_?KEY|MNEMONIC|SEED_?PHRASE|PASSWORD$)/i;

type Env = Readonly<Record<string, string | undefined>>;

function need(env: Env, name: string): string {
  const v = env[name];
  if (v === undefined || v === "") throw new Error(`${name} is required`);
  return v;
}

function address(env: Env, name: string, optional = false): Address | undefined {
  const v = env[name];
  if ((v === undefined || v === "") && optional) return undefined;
  const s = need(env, name);
  if (!isAddress(s)) throw new Error(`${name} is not an address`);
  return getAddress(s);
}

/** Refuses any variable that would hold a key or a password instead of pointing to a keystore or a file. */
export function refuseSecrets(env: Env): void {
  const bad = Object.keys(env).filter((k) => FORBIDDEN.test(k) && env[k] !== undefined && env[k] !== "");
  if (bad.length) throw new Error(`refusing secret-bearing variables (${bad.join(", ")}): use LIQUIDATION_BOT_KEYSTORE and LIQUIDATION_BOT_PASSWORD_FILE`);
}

/** `0xToken:amount,…`, per-token amounts in token units. */
export function parseTokenAmounts(name: string, s: string | undefined): Map<string, bigint> {
  const out = new Map<string, bigint>();
  if (!s) return out;
  for (const part of s.split(",")) {
    const [token, amount] = part.trim().split(":");
    if (!token || !isAddress(token) || !amount || !/^\d+$/.test(amount)) throw new Error(`${name}: bad entry "${part}"`);
    out.set(token.toLowerCase(), BigInt(amount));
  }
  return out;
}

function addresses(env: Env, name: string): Address[] {
  const v = env[name];
  if (!v) return [];
  return v.split(",").map((a) => {
    if (!isAddress(a.trim())) throw new Error(`${name}: "${a}" is not an address`);
    return getAddress(a.trim());
  });
}

function bps(env: Env, name: string, fallback: string): number {
  const v = Number(env[name] ?? fallback);
  if (!Number.isInteger(v) || v < 0 || v > 10_000) throw new Error(`${name} is not a basis-point value from 0 to 10,000`);
  return v;
}

/** The CoW inventory settings, or undefined when `LIQUIDATION_BOT_COW_ENABLED` is not `true`. */
export function loadCowSettings(env: Env, chainId: number): CowSettings | undefined {
  if (env.LIQUIDATION_BOT_COW_ENABLED !== "true") return undefined;
  const apiUrl = cowApiUrl(chainId, env.LIQUIDATION_BOT_COW_API_URL || undefined);
  if (!apiUrl) throw new Error(`LIQUIDATION_BOT_COW_ENABLED: CoW Protocol does not trade on chain ${chainId}`);
  const validitySeconds = Number(env.LIQUIDATION_BOT_COW_VALIDITY_SECONDS ?? "1800");
  if (!Number.isInteger(validitySeconds) || validitySeconds < 60) throw new Error("LIQUIDATION_BOT_COW_VALIDITY_SECONDS is below 60");
  return {
    apiUrl,
    slippageBps: bps(env, "LIQUIDATION_BOT_COW_SLIPPAGE_BPS", "100"),
    maxFeeBps: bps(env, "LIQUIDATION_BOT_COW_MAX_FEE_BPS", "100"),
    validitySeconds,
    minSell: parseTokenAmounts("LIQUIDATION_BOT_COW_MIN_SELL", env.LIQUIDATION_BOT_COW_MIN_SELL),
    retryMs: Number(env.LIQUIDATION_BOT_COW_RETRY_MS ?? "300000"),
  };
}

/** The settings every instance of the bot on a chain shares; the contracts it calls come from `loadConfig` or a manifest. */
export type Settings = Omit<Config, "adapter" | "liquidationModule" | "flashLiquidator" | "debtReserves" | "spokeDebtReserves">;

/** The shared settings from the environment (the bot runner takes the contracts from the release manifest). */
export function loadSettings(env: Env): Settings {
  refuseSecrets(env);
  const universalRouter = address(env, "LIQUIDATION_BOT_UNIVERSAL_ROUTER", true);
  const v4Quoter = address(env, "LIQUIDATION_BOT_V4_QUOTER", true);
  const v4ExactInput = env.LIQUIDATION_BOT_V4_EXACT_INPUT || undefined;
  if (v4ExactInput !== undefined && v4ExactInput !== "periphery-1.0" && v4ExactInput !== "min-hop-price") {
    throw new Error("LIQUIDATION_BOT_V4_EXACT_INPUT is periphery-1.0 or min-hop-price");
  }
  if (universalRouter && !v4ExactInput) throw new Error("LIQUIDATION_BOT_V4_EXACT_INPUT is required with LIQUIDATION_BOT_UNIVERSAL_ROUTER");
  const chainId = Number(need(env, "LIQUIDATION_BOT_CHAIN_ID"));
  const cow = loadCowSettings(env, chainId);
  const slippage = BigInt(env.LIQUIDATION_BOT_PROFIT_SLIPPAGE_BPS ?? "50");
  if (slippage > 10_000n) throw new Error("LIQUIDATION_BOT_PROFIT_SLIPPAGE_BPS is above 10,000");
  return {
    rpcUrl: need(env, "LIQUIDATION_BOT_RPC_URL"),
    chainId,
    ...(universalRouter ? { universalRouter, v4ExactInput: v4ExactInput as V4ExactInput } : {}),
    swapRoutes: parseRoutes(env.LIQUIDATION_BOT_SWAP_ROUTES),
    ...(v4Quoter ? { v4Quoter } : {}),
    routeConnectors: addresses(env, "LIQUIDATION_BOT_ROUTE_CONNECTORS"),
    ...(cow ? { cow } : {}),
    fromBlock: BigInt(env.LIQUIDATION_BOT_FROM_BLOCK ?? "0"),
    pollMs: Number(env.LIQUIDATION_BOT_POLL_MS ?? "60000"),
    maxTopUp: BigInt(env.LIQUIDATION_BOT_MAX_TOP_UP ?? "0"),
    profitSlippageBps: slippage,
    keystore: need(env, "LIQUIDATION_BOT_KEYSTORE"),
    ...(env.LIQUIDATION_BOT_PASSWORD_FILE ? { passwordFile: env.LIQUIDATION_BOT_PASSWORD_FILE } : {}),
  };
}

/** One instance's whole configuration from the environment, for a run of the bot alone (bot/src/main.ts). */
export function loadConfig(env: Env): Config {
  const settings = loadSettings(env);
  const flashLiquidator = address(env, "LIQUIDATION_BOT_FLASH_LIQUIDATOR", true);
  if (flashLiquidator && !settings.universalRouter) throw new Error("LIQUIDATION_BOT_UNIVERSAL_ROUTER is required with LIQUIDATION_BOT_FLASH_LIQUIDATOR");
  return {
    ...settings,
    adapter: address(env, "LIQUIDATION_BOT_ADAPTER")!,
    liquidationModule: address(env, "LIQUIDATION_BOT_LIQUIDATION_MODULE")!,
    ...(flashLiquidator ? { flashLiquidator } : {}),
    debtReserves: need(env, "LIQUIDATION_BOT_DEBT_RESERVES").split(",").map((r) => BigInt(r.trim())),
  };
}
