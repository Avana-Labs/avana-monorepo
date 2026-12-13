"use client"

import { useEffect } from "react"
import { useGasRefill, type GasRefillPhase } from "@/app/lib/onboarding/gas-refill"

/**
 * Reads the wallet's gas for ActionMainButton. Loaded lazily: the wallet-balance read it needs (Sandbox engine, chain
 * reads) would otherwise ride in every page that shows an action button, Home's Swap included.
 */
export function GasRefillProbe({ onChange }: { onChange: (gas: { low: boolean; phase: GasRefillPhase }) => void }) {
  const { low, phase } = useGasRefill()
  useEffect(() => onChange({ low, phase }), [low, phase, onChange])
  return null
}
