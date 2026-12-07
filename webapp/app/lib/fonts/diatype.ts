// The body font: the Diatype variable font, one file for every weight on its 100-900 axis (F1).
//
// It is served from public/ at a fixed address and declared inline in the document head, not through
// next/font. next/font puts the @font-face in a content-hashed CSS chunk under /_next/static/immutable,
// and a request for a chunk the serving deployment does not have (a page from one deploy, its CSS asked
// of the next) answers 404 with a one-year immutable cache header. A browser that once got that 404
// keeps it, and draws every page in its default serif from then on. The fixed public address exists in
// every deployment, and the inline rule needs no extra request, so no browser can be left without it.
//
// preload puts the file on the critical path, so it is there before first paint. `block`, not `swap`:
// text waits for that short fetch instead of painting another font and swapping to Diatype's own
// widths, which moved titles and wrapped lines (T3); `block` paints once, in Diatype.
//
// Because the main text waits for this file, it is kept small: scripts/subset-diatype-font.py builds it from
// the full font (assets/fonts/) with only the Latin and Greek letters, symbols and layout features the app uses,
// at slant 0, every weight kept (99 KB instead of 303 KB).

export const DIATYPE_FONT_URL = "/fonts/diatype/core/ABCDiatypeVariable-Trial-latin.woff2"

export const DIATYPE_FONT_FAMILY = "Diatype"

export const diatypeFontFaceCss =
  `@font-face{font-family:"${DIATYPE_FONT_FAMILY}";src:url("${DIATYPE_FONT_URL}") format("woff2");` +
  `font-weight:100 900;font-style:normal;font-display:block}` +
  `:root{--font-diatype-variable:"${DIATYPE_FONT_FAMILY}"}`
