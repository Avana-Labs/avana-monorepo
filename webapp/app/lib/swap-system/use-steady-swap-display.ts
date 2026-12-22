"use client"

import { useRef } from "react"

/**
 * What a swap form shows while a new quote loads, so the Buy card and the quote row never drop to "0" or vanish (Josue,
 * 22 Dec: "the only thing that should change is the review and the gas"). Review itself still waits for the real quote.
 *
 * Buy: the quote's output; while the next one loads, the last quote's rate for the same pair times the typed amount,
 * else the oracle prices (in × price in / price out); null only when none of these exist.
 * Summary: the current quote's rows; while one loads, the last rows shown, marked stale so the form can dim them.
 */
export function useSteadySwapDisplay<P>({
  pairKey,
  quoteAmount,
  quotedOutput,
  quotedInput,
  loading,
  inputPriceUsd,
  outputPriceUsd,
  preview,
}: {
  /** Input and output asset ids, e.g. "usdc>weth". */
  pairKey: string | null
  quoteAmount: number | null
  /** The current quote's output and the input it was asked for, when there is a current quote. */
  quotedOutput: number | null
  quotedInput: number | null
  loading: boolean
  inputPriceUsd: number
  outputPriceUsd: number
  preview: P | null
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
      outputAmount = (quoteAmount * inputPriceUsd) / outputPriceUsd
    }
  }

  const held = !preview && loading ? previewRef.current : null
  return { outputAmount, preview: preview ?? held, previewStale: held !== null }
}
