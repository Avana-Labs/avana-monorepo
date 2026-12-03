import { cn } from "@/lib/utils"

/**
 * The four squares clockwise from the top left, each with its delay: on hover they fill with the button's colour
 * (Avana cyan) one after another, 40ms apart, and empty in the same order.
 */
const SQUARES = [
  { x: 3.5, y: 3.5, delay: "delay-0" },
  { x: 13.5, y: 3.5, delay: "delay-[40ms]" },
  { x: 13.5, y: 13.5, delay: "delay-[80ms]" },
  { x: 3.5, y: 13.5, delay: "delay-[120ms]" },
] as const

/**
 * The header's Quick actions icon (H12): a 2x2 grid of rounded squares in the header icons' line (24px grid, 1.5
 * stroke, the button's colour). Inside a header icon button (`group/hicon`): hover fills the squares one by one, and
 * while its menu is open (`data-state=open`) the grid turns 45 degrees into a diamond and stays filled. All of it is
 * `motion-safe`: with reduced motion only the button's colour changes.
 */
export function QuickActionsIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      aria-hidden
      data-quick-actions-icon=""
      className={cn(
        "size-[18px] transition-transform duration-200 ease-out motion-safe:group-data-[state=open]/hicon:rotate-45",
        className,
      )}
    >
      {SQUARES.map((square) => (
        <rect
          key={`${square.x}-${square.y}`}
          x={square.x}
          y={square.y}
          width={7}
          height={7}
          rx={2}
          className={cn(
            "fill-transparent transition-[fill] duration-150 ease-out motion-safe:group-hover/hicon:fill-current motion-safe:group-data-[state=open]/hicon:fill-current",
            square.delay,
          )}
        />
      ))}
    </svg>
  )
}
