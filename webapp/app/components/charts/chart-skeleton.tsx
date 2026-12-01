import { cn } from "@/lib/utils"

/**
 * Loading state shaped like the chart it stands in for (the Uniswap pattern): one smooth Avana-blue
 * wave where the line will be, short dashes for the y-axis ticks on the right and the x-axis
 * labels along the bottom. It breathes gently; reduced motion holds it still.
 */
export function ChartSkeleton({ className }: { className?: string }) {
  return (
    <div aria-hidden data-testid="chart-skeleton" className={cn("chart-skeleton relative h-full w-full", className)}>
      <svg
        viewBox="0 0 720 200"
        preserveAspectRatio="none"
        className="absolute left-0 top-[8%] h-[74%] w-[calc(100%-4rem)] text-brand/35"
      >
        <path
          d="M0,150 C60,60 120,20 180,20 C240,20 300,180 360,180 C420,180 480,20 540,20 C600,20 660,60 720,150"
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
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
