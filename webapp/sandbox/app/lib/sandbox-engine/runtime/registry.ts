/**
 * Every engine module, keyed by module path (`sandbox/transactions`).
 * A function reference `sandbox/transactions:getPortfolio` resolves to
 * `ENGINE_MODULES["sandbox/transactions"].getPortfolio`.
 */
import type { RegisteredFunction } from "../_generated/server"
import * as liquidity from "../liquidity"
import * as prices from "../prices"
import * as seed from "../seed"
import * as liquidations from "../sandbox/liquidations"
import * as onboarding from "../sandbox/onboarding"
import * as rewards from "../sandbox/rewards"
import * as swap from "../sandbox/swap"
import * as transactions from "../sandbox/transactions"
import * as umbrella from "../sandbox/umbrella"
import * as askCheckins from "../wallet/askCheckins"
import * as claimPositions from "../wallet/claimPositions"
import * as collateralPositions from "../wallet/collateralPositions"
import * as debts from "../wallet/debts"
import * as notifications from "../wallet/notifications"
import * as productBalances from "../wallet/productBalances"
import * as profiles from "../wallet/profiles"

export const ENGINE_MODULES: Record<string, Record<string, unknown>> = {
  liquidity,
  prices,
  seed,
  "sandbox/liquidations": liquidations,
  "sandbox/onboarding": onboarding,
  "sandbox/rewards": rewards,
  "sandbox/swap": swap,
  "sandbox/transactions": transactions,
  "sandbox/umbrella": umbrella,
  "wallet/askCheckins": askCheckins,
  "wallet/claimPositions": claimPositions,
  "wallet/collateralPositions": collateralPositions,
  "wallet/debts": debts,
  "wallet/notifications": notifications,
  "wallet/productBalances": productBalances,
  "wallet/profiles": profiles,
}

function isRegistered(value: unknown): value is RegisteredFunction {
  return typeof value === "object" && value !== null && "handler" in value && "kind" in value
}

export function resolveEngineFunction(path: string): RegisteredFunction | null {
  const sep = path.lastIndexOf(":")
  if (sep < 0) return null
  const fn = ENGINE_MODULES[path.slice(0, sep)]?.[path.slice(sep + 1)]
  return isRegistered(fn) ? fn : null
}
