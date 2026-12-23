"use client"

import { preload } from "react-dom"
import { DIATYPE_FONT_URL } from "./diatype"

/**
 * Preloads the body font (diatype.ts) through React, as Next asks for `<link rel="preload">`. Called while the server
 * renders the HTML, it writes the preload into the first bytes of the head; in the browser React finds that link and
 * adds none. A `<link>` written in the layout's head was written again on hydration, so the browser fetched the font a
 * second time for a preload nothing used ("preloaded but not used" on every page load).
 */
export function DiatypePreload() {
  preload(DIATYPE_FONT_URL, { as: "font", type: "font/woff2", crossOrigin: "" })
  return null
}
