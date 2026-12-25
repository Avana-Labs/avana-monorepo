import type { Metadata } from "next"
import { SITE_URL } from "./site-url"

type SeoMetadataInput = {
  title: string
  description: string
  path: string
  keywords?: string[]
  index?: boolean
}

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
