import type { CSSProperties } from "react"
import { cn } from "@/lib/utils"
import { walletAvatarPixels } from "./wallet-control-shared"

/**
 * The wallet's pixel figure (`walletAvatarPixels`), drawn as itself: no tile, card or circle, the pixels filling the
 * box. Each pixel carries its light and dark colour, and the theme picks one.
 */
export function WalletAvatar({ address, className }: { address: string; className?: string }) {
  const pixels = walletAvatarPixels(address)
  return (
    <svg
      aria-hidden
      viewBox="0 0 5 5"
      shapeRendering="crispEdges"
      className={cn("shrink-0", className)}
      data-testid="wallet-avatar"
    >
      {pixels.map((pixel) => (
        <rect
          key={`${pixel.x}-${pixel.y}`}
          x={pixel.x}
          y={pixel.y}
          width={1}
          height={1}
          className="fill-[var(--px-light)] dark:fill-[var(--px-dark)]"
          style={{ "--px-light": pixel.light, "--px-dark": pixel.dark } as CSSProperties}
        />
      ))}
    </svg>
  )
}
