import { preload } from "react-dom"
import { iconPassThroughLoader } from "@/app/lib/local-asset-icons"

/** Icons on each page's first screen, measured on app.avana.cc (12-18). Preloaded from the head so they start with the HTML, not after the rows render. */
export const FIRST_SCREEN_ICONS = {
  home: ["w64/network", "w64/eth", "w64/usdc", "w64/gho", "w64/wbtc", "w64/usdt"],
  lend: ["w64/network", "w128/gho", "w64/eth", "w64/base", "w64/sol", "w64/eurc", "w64/frxusd"],
} as const

export function iconPreloadHrefs(page: keyof typeof FIRST_SCREEN_ICONS): string[] {
  return FIRST_SCREEN_ICONS[page].map((name) => iconPassThroughLoader({ src: `/asset-icons/${name}.webp` }))
}

/** Adds `<link rel="preload" as="image">` for a page's first-screen icons. Same URLs as the rendered icons, so one fetch each. */
export function IconPreload({ page }: { page: keyof typeof FIRST_SCREEN_ICONS }) {
  for (const href of iconPreloadHrefs(page)) preload(href, { as: "image", fetchPriority: "high" })
  return null
}
