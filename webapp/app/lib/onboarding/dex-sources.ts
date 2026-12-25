/**
 * The DEXs a wallet may say it provides liquidity on, asked once during onboarding and saved as `dexSources` in the
 * wallet's preferences: a signal of where our users' positions come from.
 *
 * `icon` is the logo's file in `public/asset-icons` (the files the Borrow and Loop venue headers draw).
 */
export const DEX_SOURCES: ReadonlyArray<{ id: string; label: string; icon: string }> = [
  { id: "uniswap", label: "Uniswap", icon: "uni" },
  { id: "pancakeswap", label: "PancakeSwap", icon: "pancakeswap" },
  { id: "sushiswap", label: "SushiSwap", icon: "sushiswap" },
  { id: "curve", label: "Curve", icon: "crv" },
  { id: "balancer", label: "Balancer", icon: "bal" },
  { id: "aerodrome", label: "Aerodrome", icon: "aero" },
]

/** Display-name cap, kept in step with the server's clamp in `wallet/profiles.savePreferences`. */
export const MAX_NAME_LENGTH = 10
