import { formatActionNetworkFee } from "@/app/lib/action-system/formatters"
import { fixedDigits } from "@/app/lib/format"

/** A network cost in dollars and in ETH, as the wallet shows it: "~ $0.42 · 0.0002 ETH" (B1o). */
export function networkCostText(eth: number, ethUsd: number): string {
  return `${formatActionNetworkFee(eth * ethUsd)} · ${eth >= 0.0001 ? "" : "< "}${fixedDigits(Math.max(eth, 0.0001), 4)} ETH`
}
