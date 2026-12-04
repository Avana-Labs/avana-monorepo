/**
 * The detail pages' hero chart look (HeroAreaChart), shared with its small copies (Hot markets' trends): the line's
 * colour per tone, and the soft fill under the line in that colour, fading downward.
 */
export const HERO_CHART_TONES = {
  positive: {
    stroke: "#01AACF",
    fill: "#01AACF",
    cursor: "rgba(1, 170, 207, 0.35)",
  },
  negative: {
    stroke: "#F0444C",
    fill: "#F0444C",
    cursor: "rgba(240, 68, 76, 0.35)",
  },
  neutral: {
    stroke: "hsl(var(--foreground))",
    fill: "hsl(var(--foreground))",
    cursor: "hsl(var(--foreground) / 0.28)",
  },
} as const

/** The fill's opacity at the top of the plot and at its foot. */
export const HERO_CHART_FILL_OPACITY = { top: 0.32, bottom: 0.03 } as const
