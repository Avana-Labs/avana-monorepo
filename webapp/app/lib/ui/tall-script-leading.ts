/**
 * Burmese and Lao stack marks above and below each letter: at the Latin line heights (12-16px on 12-13px text) a
 * clipped line (`truncate`, `line-clamp`) cut their tops and tails. Those two scripts only get the room they need.
 */
export const TALL_SCRIPT_LEADING_CLASS = "[&:lang(my)]:leading-[1.8] [&:lang(lo)]:leading-[1.8]"
