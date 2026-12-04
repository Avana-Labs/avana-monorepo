/**
 * A band market's pool fee tier ("0.01%", "0.05%", "0.3%", "1%"), read from the end of its name ("uni-USDC-USDS-100",
 * the fee in hundredths of a basis point); null when the name does not give one (the Sandbox's markets).
 */
export function feeTierLabel(doc: { name?: string }): string | null {
  const fee = Number(/-(\d+)$/.exec(doc.name ?? "")?.[1])
  if (!Number.isInteger(fee) || fee <= 0 || fee >= 1_000_000) return null
  return `${Number((fee / 10_000).toFixed(4))}%`
}
