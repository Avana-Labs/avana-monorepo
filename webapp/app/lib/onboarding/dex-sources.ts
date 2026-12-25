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
