/**
 * A stat card's value: the size of the detail pages' quick stats (20px, normal weight), stepping down as the text grows
 * the way the action pages' amounts do, so "$1,234,567,890" still fits a card on one line.
 */
export const STAT_VALUE_CLASS = "font-data font-normal leading-none tracking-[-0.01em] tabular-nums"

export function statValueSizeClass(value: string): string {
  const length = value.length
  if (length >= 17) return "text-[15px]"
  if (length >= 14) return "text-[17px]"
  return "text-[20px]"
}
