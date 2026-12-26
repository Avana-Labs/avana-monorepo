import { SWAP_ASSETS } from "@/app/lib/swap-system/catalog"
import type { UserAssetBalance } from "@/app/lib/swap-system/contracts"

const catalogSymbol = new Map(SWAP_ASSETS.map((asset) => [asset.id.toLowerCase(), asset.symbol.toLowerCase()]))

/** A wallet row's token symbol: its own, else the catalog's for its id. */
function rowSymbol(row: UserAssetBalance): string | undefined {
  return row.symbol?.toLowerCase() ?? catalogSymbol.get(row.assetId.toLowerCase())
}

/**
 * How much of a debt token the wallet holds. A debt's asset id is the market's ("sepolia-…-gho") while chain rows
 * carry the catalog id ("gho"), so rows match by id first, then by symbol.
 */
export function walletHoldingOf(
  rows: readonly UserAssetBalance[],
  assetId: string,
  symbol: string | undefined,
): number {
  const id = assetId.toLowerCase()
  const held = rows.filter((row) => row.sourceType === "wallet")
  const byId = held.filter((row) => [id, id.split(":").pop()].includes(row.assetId.toLowerCase()))
  if (byId.length > 0) return byId.reduce((sum, row) => sum + row.amount, 0)
  const wanted = symbol?.toLowerCase()
  if (!wanted) return 0
  return held.filter((row) => rowSymbol(row) === wanted).reduce((sum, row) => sum + row.amount, 0)
}
