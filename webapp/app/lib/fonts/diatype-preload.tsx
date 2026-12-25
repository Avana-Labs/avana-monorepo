"use client"

import { preload } from "react-dom"
import { DIATYPE_FONT_URL } from "./diatype"

/** A `<link>` written in the layout's head was written again on hydration, so the browser fetched the font a second time for a preload nothing used ("preloaded but not used" on every page load). */
export function DiatypePreload() {
  preload(DIATYPE_FONT_URL, { as: "font", type: "font/woff2", crossOrigin: "" })
  return null
}
