export const HERO_CHART_TONES = {
  positive: {
    stroke: "#978EFF",
    fill: "#978EFF",
    cursor: "rgba(151, 142, 255, 0.35)",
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

export const HERO_CHART_FILL_OPACITY = { top: 0.32, bottom: 0.03 } as const
