import { brandAsset } from "@/app/lib/brand-assets"
import type { MetadataRoute } from "next"

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Avana",
    short_name: "Avana",
    description: "Borrow against LP positions, lend and swap on Avana.",
    start_url: "/",
    display: "browser",
    background_color: "#ffffff",
    theme_color: "#978eff",
    icons: [
      { src: brandAsset("/icon-192.png"), sizes: "192x192", type: "image/png" },
      { src: brandAsset("/icon-512.png"), sizes: "512x512", type: "image/png" },
    ],
  }
}
