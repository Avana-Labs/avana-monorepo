import { formatNumber } from "@/app/lib/currency/format"

/** A check-in as the list shows it: its dollar figure grouped as the chat writes it ("ETH price below $1,400", not "$1400"). */
export function checkinLabel(description: string): string {
  return description.replace(/\$(\d+(?:\.\d+)?)(?![\d,.])/g, (written, digits: string) => {
    const value = Number(digits)
    return Number.isFinite(value) ? `$${formatNumber(value, { maximumFractionDigits: 2 })}` : written
  })
}
