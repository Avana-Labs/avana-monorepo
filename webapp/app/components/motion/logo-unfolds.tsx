import { brandAsset } from "@/app/lib/brand-assets"
import { cn } from "@/lib/utils"

export const LOGO_UNFOLDS_LOOP = brandAsset("/illustrations/avana-mark-unfolds.webp")
export const LOGO_UNFOLDS_ONCE = brandAsset("/illustrations/avana-mark-unfolds-once.webp")
const STILL = brandAsset("/illustrations/avana-mark-unfolded.webp")

export function LogoUnfolds({ once = false, className }: { once?: boolean; className?: string }) {
  return (
    <picture aria-hidden>
      <source media="(prefers-reduced-motion: reduce)" srcSet={STILL} />
      <img
        src={once ? LOGO_UNFOLDS_ONCE : LOGO_UNFOLDS_LOOP}
        alt=""
        width={256}
        height={144}
        className={cn(
          "mx-auto h-36 w-64 -translate-x-[11%] [mask-image:linear-gradient(to_bottom,black_89%,transparent)] dark:brightness-0 dark:invert",
          className,
        )}
      />
    </picture>
  )
}
