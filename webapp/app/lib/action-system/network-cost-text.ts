import { formatActionNetworkFee } from "@/app/lib/action-system/formatters"

/** A network cost in dollars and in ETH, as the wallet shows it: "~ $0.42 · 0.0002 ETH" (B1o). */
export function networkCostText(eth: number, ethUsd: number): string {
  return `${formatActionNetworkFee(eth * ethUsd)} · ${eth >= 0.0001 ? `${eth.toFixed(4)} ETH` : "< 0.0001 ETH"}`
}
