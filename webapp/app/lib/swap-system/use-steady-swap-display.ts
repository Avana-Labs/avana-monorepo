"use client"

import { useRef } from "react"

/** What a swap form shows while a new quote loads, so the Buy card and the quote row never drop to "0" or vanish. */
export function useSteadySwapDisplay<P>({
  pairKey,
  quoteAmount,
  quotedOutput,
  quotedInput,
  loading,
  inputPriceUsd,
  outputPriceUsd,
  preview,
  feeBps = 0,
}: {
  pairKey: string | null
  quoteAmount: number | null
  quotedOutput: number | null
  quotedInput: number | null
  loading: boolean
  inputPriceUsd: number
  outputPriceUsd: number
  preview: P | null
  /** Avana's fee on the tokens bought: a price-based estimate is net of it, as a quote is. */
  feeBps?: number
}): { outputAmount: number | null; preview: P | null; previewStale: boolean } {
  const rateRef = useRef<{ pairKey: string; rate: number } | null>(null)
  const previewRef = useRef<P | null>(null)

  if (pairKey && quotedOutput !== null && quotedInput !== null && quotedInput > 0 && Number.isFinite(quotedOutput)) {
    rateRef.current = { pairKey, rate: quotedOutput / quotedInput }
  }
  if (preview) previewRef.current = preview
  if (!pairKey || quoteAmount === null) previewRef.current = null

  let outputAmount: number | null = null
  if (quotedOutput !== null) outputAmount = quotedOutput
  else if (pairKey && quoteAmount !== null && quoteAmount > 0) {
    const held = rateRef.current
    if (held && held.pairKey === pairKey) outputAmount = held.rate * quoteAmount
    else if (Number.isFinite(inputPriceUsd) && inputPriceUsd > 0 && Number.isFinite(outputPriceUsd) && outputPriceUsd > 0) {
      outputAmount = ((quoteAmount * inputPriceUsd) / outputPriceUsd) * (1 - feeBps / 10_000)
    }
  }

  const held = !preview && loading ? previewRef.current : null
  return { outputAmount, preview: preview ?? held, previewStale: held !== null }
}
