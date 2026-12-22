import type { Metadata } from "next"
import { SITE_URL } from "./site-url"

type SeoMetadataInput = {
  title: string
  description: string
  path: string
  keywords?: string[]
  // Opt a route back into indexing. The root layout defaults every app route to noindex; routes
  // that render public content for guests (/, /ask, Borrow, Lend and their detail pages)
  // pass index: true. The wallet dashboard stays noindex.
  index?: boolean
}

/**
 * The share card (app/opengraph-image.tsx). A page's own `openGraph` replaces the root layout's whole, image included,
 * so every page below the home page names it again; the address is resolved against `metadataBase`. The home page
 * sits beside the image file and keeps the one Next writes for it (served from whichever host serves the app).
 */
const SHARE_IMAGE = {
  url: "/opengraph-image",
  width: 1200,
  height: 630,
  alt: "Avana: a new Aave v4 lending market built for AMM markets",
}

export function buildSeoMetadata({ title, description, path, keywords, index }: SeoMetadataInput): Metadata {
  const url = `${SITE_URL}${path}`
  const images = path === "/" ? {} : { images: [SHARE_IMAGE] }

  return {
    title,
    description,
    keywords,
    ...(index ? { robots: { index: true, follow: true } } : {}),
    alternates: {
      canonical: path,
    },
    openGraph: {
      type: "website",
      url,
      title,
      description,
      siteName: "Avana",
      ...images,
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      ...images,
    },
  }
}
