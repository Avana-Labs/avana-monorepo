import { ActionTokenIcon, ActionTokenPairIcon } from "@/app/components/action-page/action-token-icon"
import type { SwapAsset } from "@/app/lib/swap-system"

export function SwapAssetIcon({
  asset,
  size = "md",
  className,
}: {
  asset: SwapAsset
  size?: "sm" | "pill" | "md"
  className?: string
}) {
  if (asset.isLpToken && asset.lpUnderlyingSymbols) {
    const [collateralSymbol, borrowSymbol] = asset.lpUnderlyingSymbols
    return (
      <ActionTokenPairIcon
        collateralSymbol={collateralSymbol}
        borrowSymbol={borrowSymbol}
        size={size}
        className={className}
      />
    )
  }
  return <ActionTokenIcon symbol={asset.symbol} size={size} className={className} />
}
