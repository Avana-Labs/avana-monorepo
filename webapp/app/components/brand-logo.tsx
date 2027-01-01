import { brandAsset } from "@/app/lib/brand-assets"
import { cn } from "@/lib/utils"
/* eslint-disable @next/next/no-img-element */

type BrandLogoProps = {
  mobileOnly?: boolean
  className?: string
  visibleFrom?: "xl"
  /** 40px tall, drawn from the logo's own vector file, so it is sharp at any size. */
  large?: boolean
}

const TRANSPARENT_PIXEL = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"

const HEADER_WORDMARK_PATH = brandAsset("/avana-wordmark-h36.png")
const HEADER_WORDMARK_SRCSET = `${HEADER_WORDMARK_PATH} 1x, ${brandAsset("/avana-wordmark-h72.png")} 2x, ${brandAsset("/avana-wordmark-h108.png")} 3x`
const LARGE_WORDMARK_PATH = brandAsset("/avana-wordmark.svg")
const HEADER_ICON_PATH = brandAsset("/avana-icon-32.png")
const HEADER_ICON_SRCSET = `${HEADER_ICON_PATH} 1x, ${brandAsset("/avana-icon-64.png")} 2x, ${brandAsset("/avana-icon-96.png")} 3x`
const SITE_NAME = "Avana"

export function BrandLogo({ mobileOnly = false, className, visibleFrom, large = false }: BrandLogoProps) {
  const img = (
    <img
      src={large ? LARGE_WORDMARK_PATH : HEADER_WORDMARK_PATH}
      srcSet={large ? undefined : HEADER_WORDMARK_SRCSET}
      alt={`${SITE_NAME} logo`}
      width={large ? 101 : 91}
      height={large ? 40 : 36}
      loading="eager"
      fetchPriority="high"
      className={cn(mobileOnly ? "h-[60px] w-auto" : large ? "h-10 w-auto" : "h-[36px] w-auto", "dark:brightness-0 dark:invert")}
    />
  )
  return (
    // className must live on the wrapper — hiding only the <img> leaves an inline-flex strut that shifts vertical centering vs BrandIcon routes.
    <span className={cn("inline-flex items-center overflow-hidden", className)}>
      {visibleFrom === "xl" ? (
        <picture>
          <source media="(max-width: 1279.98px)" srcSet={TRANSPARENT_PIXEL} />
          {img}
        </picture>
      ) : (
        img
      )}
    </span>
  )
}

type BrandIconProps = {
  className?: string
  mono?: boolean
}

export function BrandIcon({ className, mono = false }: BrandIconProps) {
  return (
    <span className={cn("inline-flex items-center overflow-hidden", className)}>
      {/* Plain img avoids next/image SSR markup drift in the mobile header. */}
      <img
        src={HEADER_ICON_PATH}
        srcSet={HEADER_ICON_SRCSET}
        alt="Avana logo"
        width={32}
        height={32}
        loading="eager"
        fetchPriority="high"
        className={cn("h-8 w-8 dark:brightness-0 dark:invert", mono && "brightness-0")}
      />
    </span>
  )
}
