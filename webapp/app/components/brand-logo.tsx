import { brandAsset } from "@/app/lib/brand-assets"
import { cn } from "@/lib/utils"
/* eslint-disable @next/next/no-img-element */

type BrandLogoProps = {
  mobileOnly?: boolean
  className?: string
  visibleFrom?: "xl"
}

const TRANSPARENT_PIXEL = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"

const HEADER_WORDMARK_PATH = brandAsset("/avana-wordmark-h36.png")
const HEADER_WORDMARK_SRCSET = `${HEADER_WORDMARK_PATH} 1x, ${brandAsset("/avana-wordmark-h72.png")} 2x, ${brandAsset("/avana-wordmark-h108.png")} 3x`
// The logo's own icon files (Avana Icon Personal and White), their canvas cropped to the icon: purple in the light
// theme, white in the dark one.
const HEADER_ICON_PURPLE = brandAsset("/avana-icon-purple.svg")
const HEADER_ICON_WHITE = brandAsset("/avana-icon-white.svg")
const SITE_NAME = "Avana"

export function BrandLogo({ mobileOnly = false, className, visibleFrom }: BrandLogoProps) {
  const img = (
    <img
      src={HEADER_WORDMARK_PATH}
      srcSet={HEADER_WORDMARK_SRCSET}
      alt={`${SITE_NAME} logo`}
      width={91}
      height={36}
      loading="eager"
      fetchPriority="high"
      className={cn(mobileOnly ? "h-[60px] w-auto" : "h-[36px] w-auto", "dark:brightness-0 dark:invert")}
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
}

/** The Avana icon, 32 px tall: Avana purple in the light theme, white in the dark one. */
export function BrandIcon({ className }: BrandIconProps) {
  const icon = "h-8 w-auto"
  return (
    <span className={cn("inline-flex size-8 items-center justify-center overflow-hidden", className)}>
      {/* Plain img avoids next/image SSR markup drift in the mobile header. */}
      <img src={HEADER_ICON_PURPLE} alt="Avana logo" width={29} height={32} loading="eager" fetchPriority="high" className={cn(icon, "dark:hidden")} data-testid="brand-icon" />
      <img src={HEADER_ICON_WHITE} alt="" aria-hidden width={29} height={32} loading="eager" className={cn(icon, "hidden dark:block")} />
    </span>
  )
}
