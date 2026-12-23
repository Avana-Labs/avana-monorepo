import { cn } from "@/lib/utils"
/* eslint-disable @next/next/no-img-element */

type BrandLogoProps = {
  mobileOnly?: boolean
  className?: string
  /** The caller hides the wordmark below this breakpoint: serve a 1px placeholder there instead
   *  of downloading the 30KB PNG (an eager high-priority <img> loads even when display:none). */
  visibleFrom?: "xl"
}

const TRANSPARENT_PIXEL = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"

/** The wordmark drawn at 36px tall (92px wide), with 2x and 3x copies so it stays sharp on high-density screens. */
const HEADER_WORDMARK_PATH = "/avana-wordmark-h36.png"
const HEADER_WORDMARK_SRCSET = "/avana-wordmark-h36.png 1x, /avana-wordmark-h72.png 2x, /avana-wordmark-h108.png 3x"
const SITE_NAME = "Avana"

export function BrandLogo({ mobileOnly = false, className, visibleFrom }: BrandLogoProps) {
  const img = (
    <img
      src={HEADER_WORDMARK_PATH}
      srcSet={HEADER_WORDMARK_SRCSET}
      alt={`${SITE_NAME} logo`}
      width={92}
      height={36}
      loading="eager"
      fetchPriority="high"
      // White in dark mode: the wordmark drawn in the page's light text colour.
      className={cn(mobileOnly ? "h-[60px] w-auto" : "h-[36px] w-auto", "dark:brightness-0 dark:invert")}
    />
  )
  return (
    // className must live on the wrapper — hiding only the <img> leaves an
    // inline-flex strut that shifts vertical centering vs BrandIcon routes.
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
  /** One colour like the icons beside it: black in light mode (dark mode always turns the mark white). */
  mono?: boolean
}

export function BrandIcon({ className, mono = false }: BrandIconProps) {
  return (
    <span className={cn("inline-flex items-center overflow-hidden", className)}>
      {/* Plain img avoids next/image SSR markup drift in the mobile header. */}
      <img
        src="/avana-icon-32.png"
        srcSet="/avana-icon-32.png 1x, /avana-icon-64.png 2x, /avana-icon-96.png 3x"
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
