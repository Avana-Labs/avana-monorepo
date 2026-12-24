/**
 * The dotted backdrop under Avana's charts: an 18px grid of 1px dots fading out toward the edges, black dots in light
 * mode and white in dark. The hero charts use it, and the interest rate model's curve (Josue, 23 Dec 2026). Goes on
 * the chart's positioned box; the dots sit on its ::before, so they never take clicks.
 */
export const CHART_DOT_GRID_CLASS =
  "before:pointer-events-none before:absolute before:inset-0 before:bg-[radial-gradient(circle_at_1px_1px,rgba(0,0,0,0.12)_1px,transparent_0)] before:[background-size:18px_18px] before:[mask-image:radial-gradient(ellipse_at_center,black_58%,transparent_100%)] before:content-[''] dark:before:bg-[radial-gradient(circle_at_1px_1px,rgba(255,255,255,0.12)_1px,transparent_0)]"
