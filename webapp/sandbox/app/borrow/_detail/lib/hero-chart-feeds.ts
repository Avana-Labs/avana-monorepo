

function addressFromExplorerUrl(url?: string): string | null {
  return url?.match(/0x[a-fA-F0-9]{40}/)?.[0] ?? null
}

export function resolveHeroContractAddress(id: string, explorerUrl?: string): string {
  const fromExplorer = addressFromExplorerUrl(explorerUrl)
  if (fromExplorer) return fromExplorer
  const fallback = Array.from(id)
    .map((char) => char.charCodeAt(0).toString(16).padStart(2, "0"))
    .join("")
    .padEnd(40, "0")
    .slice(0, 40)
  return `0x${fallback}`
}

export function formatHeroContractLabel(address: string): string {
  return `${address.slice(0, 6)}...${address.slice(-4)}`
}

/**
 * Seeded synthetic addresses are an 8-hex chunk repeated five times. They point at no
 * real contract, so the hero must not offer an explorer link or copy action for them.
 */
export function isPlaceholderHeroContractAddress(address?: string | null): boolean {
  const body = address?.match(/^0x([a-fA-F0-9]{40})$/)?.[1]
  if (!body) return false
  const chunk = body.slice(0, 8).toLowerCase()
  return body.toLowerCase() === chunk.repeat(5)
}
