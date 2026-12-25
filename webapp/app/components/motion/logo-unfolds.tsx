import { cn } from "@/lib/utils"

const LOOP = "/illustrations/avana-mark-unfolds.webp"
/** Plays once, 2.4 s, and rests on the logo. */
export const LOGO_UNFOLDS_ONCE = "/illustrations/avana-mark-unfolds-once.webp"
const STILL = "/illustrations/avana-mark-unfolded.webp"

/**
 * The website's logo animation: the feathers fan out into the Avana mark. The mark rests right of the frame's middle,
 * so the frame sits a little left. Still for a person who turned motion off.
 */
export function LogoUnfolds({ once = false, className }: { once?: boolean; className?: string }) {
  return (
    <picture aria-hidden>
      <source media="(prefers-reduced-motion: reduce)" srcSet={STILL} />
      <img
        src={once ? LOGO_UNFOLDS_ONCE : LOOP}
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
