import { formatActionNetworkFee } from "@/app/lib/action-system/formatters"
import { fixedDigits } from "@/app/lib/format"

export function networkCostText(eth: number, ethUsd: number): string {
  return `${formatActionNetworkFee(eth * ethUsd)} · ${eth >= 0.0001 ? "" : "< "}${fixedDigits(Math.max(eth, 0.0001), 4)} ETH`
}
