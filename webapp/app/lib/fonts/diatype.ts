// It is served from public/ at a fixed address and declared inline in the document head, not through next/font. next/font puts the @font-face in a content-hashed CSS chunk under /_next/static/immutable, and a request for a chunk the serving deployment does not have (a page from one deploy, its CSS asked of the next) answers 404 with a one-year immutable cache header.

export const DIATYPE_FONT_URL = "/fonts/diatype/core/ABCDiatypeVariable-latin.woff2"

export const DIATYPE_FONT_FAMILY = "Diatype"

export const diatypeFontFaceCss =
  `@font-face{font-family:"${DIATYPE_FONT_FAMILY}";src:url("${DIATYPE_FONT_URL}") format("woff2");` +
  `font-weight:100 900;font-style:normal;font-display:block}` +
  `:root{--font-diatype-variable:"${DIATYPE_FONT_FAMILY}"}`
