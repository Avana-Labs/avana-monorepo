import { cn } from "@/lib/utils"

/**
 * Loading state shaped like the chart it stands in for (the Uniswap pattern): a smooth Avana-blue
 * wave where the line will be, drifting left, with short dashes for the y-axis ticks on the right
 * and the x-axis labels along the bottom. The path spans two frame widths so the drift loops
 * seamlessly (globals.css); the page's real chart replaces it in one frame. Reduced motion holds it still.
 */
const WAVE =
  "M0,100 C60,20 120,20 180,100 C240,180 300,180 360,100 C420,20 480,20 540,100 C600,180 660,180 720,100 " +
  "C780,20 840,20 900,100 C960,180 1020,180 1080,100 C1140,20 1200,20 1260,100 C1320,180 1380,180 1440,100"

export function ChartSkeleton({ className }: { className?: string }) {
  return (
    <div aria-hidden data-testid="chart-skeleton" className={cn("chart-skeleton relative h-full w-full", className)}>
      <svg
        viewBox="0 0 720 200"
        preserveAspectRatio="none"
        // Low in the plot, just above the date labels: never across the figure and its change line at the top
        // (Josue, 22 Dec). A drawing, so the brand cyan itself, not text-brand's darker cyan for text.
        className="absolute bottom-[12%] left-0 h-[26%] w-[calc(100%-4rem)] overflow-hidden text-[hsl(var(--brand)/0.35)]"
      >
        <path
          className="chart-skeleton-wave"
          d={WAVE}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.25"
          vectorEffect="non-scaling-stroke"
          strokeLinecap="round"
        />
      </svg>
      <div className="absolute bottom-[14%] right-0 top-[4%] flex w-8 flex-col justify-between">
        {Array.from({ length: 5 }).map((_, index) => (
          <span key={index} className="h-1.5 w-6 rounded-full bg-brand/15" />
        ))}
      </div>
      <div className="absolute bottom-0 left-[8%] right-[18%] flex justify-between">
        {Array.from({ length: 5 }).map((_, index) => (
          <span key={index} className="h-1.5 w-12 rounded-full bg-brand/15" />
        ))}
      </div>
    </div>
  )
}
